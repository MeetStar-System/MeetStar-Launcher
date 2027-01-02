import Input from '../../components/ui/Input'
import IconButton from '../../components/ui/IconButton'
import { notify } from '../../components/ui/toast'
import RefreshIcon from '../../components/ui/RefreshIcon'
import Select from '../../components/ui/Select'
import { createPortal } from 'react-dom'
import { WorkshopCache } from '../../api/workshopCache'
import { Skeleton } from '../../components/ui/Skeleton'
import { rememberWorkshop, workshopFilters, workshopScroll } from './modFilters'
import type { useInstallQueue } from './installQueue'
import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import WorkshopDetail from './WorkshopDetail'
import Preview from './WorkshopPreview'
import {
  lookupWorkshop,
  openModPage,
  searchWorkshop,
  subscribeMod,
  type WorkshopItem,
  type WorkshopSearch,
} from '../../api/mods'
import { IpcError, IpcErrorCode } from '../../api/ipc'
import Checkbox from '../../components/ui/Checkbox'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import { workshopTagLabel } from '../../i18n'
import { useLocale } from '../../i18n/react'
import {
  playEnter,
  playWorkshopRows,
  transitionWorkshop,
  useEnter,
  useSkeletonPulse,
} from '../../motion'
import type { InstalledMod } from '../../types'
import { workshopItemId } from './workshopItemId'
import './SteamWorkshop.css'

interface Props {
  selected: WorkshopItem | null
  onSelect: (item: WorkshopItem | null) => void
  game: string
  toolbar?: HTMLDivElement | null
  queue?: ReturnType<typeof useInstallQueue>
  visible: boolean
  supported: boolean
  installed: Map<string, InstalledMod>
  subscriptions: string[] | null
  locked: boolean
  errorMessage: (error: unknown) => string
  onSubscribed: (ids: string[]) => void
}

function SubscribedIcon() {
  const ref = useEnter<HTMLSpanElement>('pop')
  return (
    <span ref={ref} className="workshop-check">
      <Icon name="check" size={14} />
    </span>
  )
}

const initial: WorkshopSearch = { query: '', page: 1, sort: 'popular', tag: '' }
type Page = Awaited<ReturnType<typeof searchWorkshop>> & { external?: boolean }

const pagesCache = new WorkshopCache<Page>(20)

function WorkshopOffline({ retrying, refresh }: { retrying: boolean; refresh: () => void }) {
  const { t } = useLocale()
  const ref = useEnter<HTMLDivElement>('rise')
  return (
    <div ref={ref} className="workshop-failure">
      <span className="workshop-offline" aria-hidden="true">
        <Icon name="brand-steam" size={104} className="workshop-offline-logo" />
        <Icon name="link-off" size={34} className="workshop-offline-badge" />
      </span>
      <div role="alert">
        <strong>{t('workshop.failureTitle')}</strong>
        <p>{t('workshop.failed')}</p>
      </div>
      <Btn onClick={refresh} disabled={retrying} aria-busy={retrying}>
        <RefreshIcon busy={retrying} />
        {t('workshop.retry')}
      </Btn>
    </div>
  )
}

function WorkshopSkeleton() {
  const pulse = useSkeletonPulse<HTMLDivElement>()
  return (
    <div ref={pulse} className="workshop-placeholders" aria-hidden="true">
      {Array.from({ length: 12 }, (_, index) => (
        <div key={index} className="workshop-card">
          <div className="workshop-show">
            <Skeleton shape="block" className="workshop-preview" height="auto" pulse={false} />
            <Skeleton width="72%" height="1.5em" pulse={false} />
          </div>
          <div className="workshop-card-actions">
            <Skeleton width="28%" pulse={false} />
            <Skeleton width="64px" height="26px" pulse={false} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 工坊浏览条件只在当前游戏内保留。查询失败仍可通过编号查看公开条目或打开 Steam。 */
export default function SteamWorkshop({
  game,
  selected,
  onSelect,
  toolbar,
  queue,
  visible,
  supported,
  installed,
  subscriptions,
  locked,
  errorMessage,
  onSubscribed,
}: Props) {
  const { t, locale } = useLocale()
  const [request, setRequest] = useState<WorkshopSearch>(() =>
    supported ? workshopFilters(game) : initial,
  )
  const [input, setInput] = useState(request.query)
  const subscriptionKey = JSON.stringify(subscriptions)
  const [querySubscriptions, setQuerySubscriptions] = useState(subscriptionKey)
  const [result, setResult] = useState<Page | null>(null)
  const [manual, setManual] = useState<'retry' | 'refresh' | null>(null)
  const completeRefresh = useEffectEvent((success: boolean) => {
    if (!manual) return
    setManual(null)
    notify(
      t(
        !success
          ? 'toast.workshopFailed'
          : manual === 'retry'
            ? 'toast.workshopConnected'
            : 'toast.workshopRefreshed',
      ),
      { tone: success ? 'success' : 'error' },
    )
  })
  const [failure, setFailure] = useState('')
  const [validation, setValidation] = useState('')
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (selected || !visible || !trigger.current) return
    trigger.current.focus({ preventScroll: true })
    trigger.current = null
    if (list.current) list.current.scrollTop = workshopScroll(game)
  }, [game, selected, visible])
  const direct = workshopItemId(request.query)
  const busy = locked || pending !== null
  // 订阅变化由父列表即时反映，避免每次订阅都重载整个网格。
  const keyFor = (snapshot: string) =>
    JSON.stringify([
      game,
      supported,
      request.query,
      request.sort,
      request.tag,
      request.page,
      snapshot,
    ])
  const currentQuery = useEffectEvent(() => ({
    snapshot: subscriptionKey,
    key: keyFor(subscriptionKey),
  }))
  useLayoutEffect(() => {
    if (!visible) return
    if (!supported && !direct) {
      setResult(null)
      setFailure('')
      return
    }
    let disposed = false
    const { snapshot, key } = currentQuery()
    setFailure('')
    setQuerySubscriptions(snapshot)
    async function lookup(): Promise<Page> {
      const item = await lookupWorkshop(game, direct)
      return {
        external: true,
        total: 1,
        items: [
          { ...item, description: '', tags: [], preview: null, updated: 0, subscribed: false },
        ],
      }
    }
    const page = pagesCache.read(key, () => (supported ? searchWorkshop(game, request) : lookup()))
    if (!(page instanceof Promise)) {
      completeRefresh(true)
      setResult(page)
      return
    }
    setResult(null)
    void page
      .catch((error) => {
        // 客户端不可用时允许公开编号查询，降级结果不覆盖正常查询。
        if (!supported || !direct || disposed) throw error
        return lookup()
      })
      .then((value) => {
        if (disposed) return
        completeRefresh(true)
        setResult(value)
      })
      .catch((error) => {
        if (disposed) return
        completeRefresh(false)
        setFailure(
          error instanceof IpcError && error.code === IpcErrorCode.MOD_UNSUPPORTED
            ? 'workshop.unavailable'
            : direct
              ? 'workshop.lookupFailed'
              : 'workshop.failed',
        )
      })
    return () => {
      disposed = true
    }
  }, [game, visible, supported, request, direct])
  useLayoutEffect(() => {
    if (!visible || !result || !list.current) return
    list.current.scrollTop = workshopScroll(game)
    const stopRows = playWorkshopRows(list.current)
    const footer = list.current.parentElement?.querySelector<HTMLElement>('.workshop-pages')
    const tween = footer && playEnter(footer, 'rise')
    return () => {
      stopRows()
      tween?.kill()
    }
  }, [result, game, visible])
  function run(next: WorkshopSearch, action: 'retry' | 'refresh' | null = null) {
    setManual(action)
    setValidation('')
    setActionError('')
    setFailure('')
    rememberWorkshop(game, next)
    setRequest({ ...next })
  }
  function refresh() {
    pagesCache.remove(keyFor(subscriptionKey))
    run(request, failure === 'workshop.failed' ? 'retry' : 'refresh')
  }
  function submit() {
    const raw = input.trim()
    const id = workshopItemId(raw)
    if (!id && (/^\d+$/.test(raw) || /^https?:/i.test(raw) || (!supported && raw))) {
      setValidation('workshop.invalid')
      return
    }
    if (!id && new TextEncoder().encode(raw).length > 128) {
      setValidation('workshop.tooLong')
      return
    }
    run({ ...initial, query: id || raw, sort: raw && !id ? 'relevant' : 'popular' })
  }
  async function subscribe(item: WorkshopItem) {
    if (busy) return
    setActionError('')
    setPending(item.id)
    try {
      const ids = await subscribeMod(game, item.id)
      queue?.remove(item.id)
      pagesCache.remove(keyFor(subscriptionKey))
      onSubscribed(ids)
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setPending(null)
    }
  }
  function platform(id: string) {
    setActionError('')
    void openModPage(game, 'steam', id).catch((error) => setActionError(errorMessage(error)))
  }
  const external = !supported || !!result?.external
  function isSubscribed(item: WorkshopItem) {
    // 查询之后的订阅和退订会更新父级列表，切回工坊时仍保留搜索结果。
    if (subscriptionKey !== querySubscriptions && subscriptions)
      return subscriptions.includes(item.id)
    return item.subscribed
  }
  function action(item: WorkshopItem, prominent = false) {
    if (external) return <Btn onClick={() => platform(item.id)}>{t('workshop.open')}</Btn>
    const subscribed = isSubscribed(item)
    const loading = pending === item.id
    if (prominent) {
      return (
        <Btn
          size="md"
          variant={subscribed ? 'ghost' : 'primary'}
          aria-live="polite"
          aria-busy={loading}
          disabled={busy || subscribed}
          onClick={() => void subscribe(item)}
        >
          {loading ? (
            <Icon name="refresh" size={14} className="icon-spin" />
          ) : subscribed ? (
            <SubscribedIcon />
          ) : (
            <Icon name="download" size={15} />
          )}
          {t(loading ? 'workshop.subscribing' : subscribed ? 'mods.subscribed' : 'mods.subscribe')}
        </Btn>
      )
    }
    // 网格卡内用纯图标按钮，文字进 tooltip；订阅完成后转为对勾态并禁用。
    const icon = loading ? 'refresh' : subscribed ? 'check' : 'download'
    const label = t(
      loading ? 'workshop.subscribing' : subscribed ? 'mods.subscribed' : 'mods.subscribe',
    )
    return (
      <IconButton
        icon={icon}
        label={label}
        tooltip={label}
        tooltipSide="top"
        className="workshop-subscribe"
        aria-live="polite"
        busy={loading}
        disabled={busy || subscribed}
        onClick={() => void subscribe(item)}
      />
    )
  }
  function status(item: WorkshopItem) {
    if (installed.get('steam:' + item.id)?.isAvailable) return t('workshop.installed')
    if (isSubscribed(item)) return t('workshop.waiting')
    return workshopTagLabel(locale, item.tags[0] ?? '')
  }
  const pages = Math.max(1, Math.min(1000, Math.ceil((result?.total ?? 0) / 50)))
  const tags = new Set(result?.items.flatMap((item) => item.tags) ?? [])
  if (request.tag) tags.add(request.tag)
  const idle = !supported && !direct
  const retrying = manual === 'retry' && !failure && !result && !idle
  const tools = (
    <form
      className="workshop-tools"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="workshop-search">
        <Input
          type="search"
          maxLength={2048}
          value={input}
          className="mods-search"
          aria-label={t('workshop.search')}
          placeholder={t(supported ? 'workshop.placeholder' : 'mods.workshopInput')}
          onChange={(event) => {
            setInput(event.target.value)
            setValidation('')
          }}
        />
        <IconButton type="submit" icon="search" label={t('workshop.search')} tooltipSide="top" />
      </div>
      {supported && !direct && (
        <>
          <Select<WorkshopSearch['sort']>
            label={t('workshop.sort')}
            value={request.sort}
            options={(request.query
              ? (['relevant', 'popular', 'recent'] as const)
              : (['popular', 'recent'] as const)
            ).map((value) => ({ value, label: t(`workshop.${value}`) }))}
            onChange={(sort) => run({ ...request, sort, page: 1 })}
          />
          <Select
            reserveScrollbar
            label={t('workshop.tags')}
            value={request.tag}
            options={[
              { value: '', label: t('workshop.tags') },
              ...[...tags]
                .map((value) => ({ value, label: workshopTagLabel(locale, value) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale)),
            ]}
            onChange={(tag) => run({ ...request, tag, page: 1 })}
          />
        </>
      )}
      {direct && (
        <IconButton
          icon="x"
          tooltipSide="top"
          label={t('mods.clearSearch')}
          onClick={() => {
            setInput('')
            run(initial)
          }}
        />
      )}
      {!idle && (
        <IconButton
          icon="refresh"
          tooltipSide="top"
          label={t('mods.refresh')}
          busy={manual === 'refresh'}
          disabled={!result && !failure}
          onClick={refresh}
        />
      )}
    </form>
  )
  return (
    <>
      {visible && selected && (
        <WorkshopDetail
          key={selected.id}
          game={game}
          snapshot={selected}
          knownTitle={(id) =>
            result?.items.find((entry) => entry.id === id)?.title ||
            installed.get('steam:' + id)?.name
          }
          external={external}
          action={(item) => action(item, true)}
          actionError={actionError}
          openItem={platform}
        />
      )}
      <section hidden={!visible || !!selected} className="workshop">
        {visible && !selected && (toolbar ? createPortal(tools, toolbar) : tools)}
        {validation && <p role="alert">{t(validation)}</p>}
        {actionError && !selected && (
          <p className="mods-notice mods-error" role="alert">
            {actionError}
          </p>
        )}
        {external && <p className="mods-notice">{t('workshop.unavailable')}</p>}
        {failure && failure !== 'workshop.failed' && (
          <div className="mods-notice" role="alert">
            {t(failure)}{' '}
            <Btn onClick={refresh}>
              <RefreshIcon />
              {t('workshop.retry')}
            </Btn>
          </div>
        )}
        <div
          className="workshop-results"
          aria-busy={visible && !result && !idle && !failure}
          ref={list}
          onScroll={(event) => {
            if (result && visible && !selected) workshopScroll(game, event.currentTarget.scrollTop)
          }}
        >
          {(failure === 'workshop.failed' || retrying) && (
            <WorkshopOffline retrying={retrying} refresh={refresh} />
          )}
          {visible && !result && !idle && !failure && !retrying && (
            <>
              <span className="workshop-loading" role="status">
                {t('workshop.loading')}
              </span>
              <WorkshopSkeleton />
            </>
          )}
          {result?.items.length === 0 && <p className="mods-empty">{t('workshop.empty')}</p>}
          {result?.items.map((item) => (
            <article key={item.id} className="workshop-card">
              {queue &&
                !external &&
                !isSubscribed(item) &&
                !installed.get('steam:' + item.id)?.isAvailable && (
                  <label className="workshop-choice">
                    <Checkbox
                      variant="overlay"
                      disabled={busy}
                      aria-label={t('workshop.select', { name: item.title })}
                      checked={queue.items.some((choice) => choice.id === item.id)}
                      onChange={(event) =>
                        event.target.checked ? queue.add([item]) : queue.remove(item.id)
                      }
                    />
                  </label>
                )}
              <button
                className="workshop-show"
                data-workshop-origin={selected?.id === item.id ? '' : undefined}
                onClick={(event) => {
                  trigger.current = event.currentTarget
                  setActionError('')
                  if (list.current) workshopScroll(game, list.current.scrollTop)
                  transitionWorkshop(event.currentTarget, () => onSelect(item))
                }}
              >
                <Preview key={item.preview} item={item} />
                <strong title={item.title}>{item.title}</strong>
              </button>
              <div className="workshop-card-actions">
                <span>{status(item)}</span>
                {action(item)}
              </div>
            </article>
          ))}
        </div>
        {pages > 1 && (
          <div className="workshop-pages">
            <IconButton
              icon="chevron-left"
              tooltipSide="top"
              label={t('workshop.previous')}
              disabled={request.page === 1}
              onClick={() => run({ ...request, page: request.page - 1 })}
            />
            {t('workshop.pages', { page: request.page, pages })}
            <IconButton
              icon="chevron-right"
              tooltipSide="top"
              label={t('workshop.next')}
              disabled={request.page >= pages}
              onClick={() => run({ ...request, page: request.page + 1 })}
            />
          </div>
        )}
      </section>
    </>
  )
}
