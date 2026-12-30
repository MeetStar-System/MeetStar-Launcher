import { notify } from '../../components/ui/toast'
import RefreshIcon from '../../components/ui/RefreshIcon'
import Select from '../../components/ui/Select'
import { createPortal } from 'react-dom'
import { WorkshopCache } from '../../api/workshopCache'
import { Skeleton } from '../../components/ui/Skeleton'
import { rememberWorkshop, workshopFilters, workshopScroll } from './modFilters'
import type { useInstallQueue } from './installQueue'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  loadWorkshopPreview,
  lookupWorkshop,
  openModPage,
  searchWorkshop,
  subscribeMod,
  type WorkshopItem,
  type WorkshopSearch,
} from '../../api/mods'
import { IpcError, IpcErrorCode } from '../../api/ipc'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import { useLocale } from '../../i18n/react'
import { playEnter, useEnter, useForceMountPresence, useSkeletonPulse } from '../../motion'
import type { InstalledMod } from '../../types'
import { workshopItemId } from './workshopItemId'
import './SteamWorkshop.css'

interface Props {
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

function Preview({ item }: { item: WorkshopItem }) {
  const frame = useRef<HTMLSpanElement>(null)
  const url = item.preview
  const [src, setSrc] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    const element = frame.current
    if (!url || !element) return
    let disposed = false
    let objectUrl: string | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void loadWorkshopPreview(url)
          .then((value) => {
            if (disposed) {
              URL.revokeObjectURL(value)
              return
            }
            objectUrl = value
            setSrc(value)
          })
          .catch((error) => {
            if (disposed) return
            setStatus('failed')
            console.warn('工坊预览图读取失败', error)
          })
      },
      { rootMargin: '120px' },
    )
    observer.observe(element)
    return () => {
      disposed = true
      observer.disconnect()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url])
  return (
    <span ref={frame} className="workshop-preview" aria-hidden="true">
      {(!url || status === 'failed') && Array.from(item.title)[0]}
      {url && status === 'loading' && <Skeleton shape="block" height="100%" />}
      {src && status !== 'failed' && (
        <img
          alt=""
          src={src}
          onLoad={() => setStatus('ready')}
          onError={() => setStatus('failed')}
        />
      )}
    </span>
  )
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
    )
  })
  const [failure, setFailure] = useState('')
  const [validation, setValidation] = useState('')
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [selected, setSelected] = useState<WorkshopItem | null>(null)
  const [open, setOpen] = useState(false)
  const [hidden, drawerRef] = useForceMountPresence(open, 'drawer')
  const [shadeHidden, shadeRef] = useForceMountPresence(open, 'scrim')
  const trigger = useRef<HTMLButtonElement | null>(null)
  const list = useRef<HTMLDivElement>(null)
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
    const tween = playEnter(list.current, 'rise')
    return () => {
      tween.kill()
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
  const external = !supported || result?.external
  function isSubscribed(item: WorkshopItem) {
    // 查询之后的订阅和退订会更新父级列表，切回工坊时仍保留搜索结果。
    if (subscriptionKey !== querySubscriptions && subscriptions)
      return subscriptions.includes(item.id)
    return item.subscribed
  }
  function action(item: WorkshopItem) {
    if (external) return <Btn onClick={() => platform(item.id)}>{t('workshop.open')}</Btn>
    const subscribed = isSubscribed(item)
    const loading = pending === item.id
    return (
      <Btn
        size="sm"
        variant="ghost"
        className="workshop-subscribe"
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
  function status(item: WorkshopItem) {
    if (installed.get('steam:' + item.id)?.isAvailable) return t('workshop.installed')
    if (isSubscribed(item)) return t('workshop.waiting')
    return item.tags[0] ?? ''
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
        <input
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
        <Btn type="submit" size="sm" variant="ghost">
          {t('workshop.search')}
        </Btn>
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
            label={t('workshop.tags')}
            value={request.tag}
            options={[
              { value: '', label: t('workshop.tags') },
              ...[...tags].sort().map((value) => ({ value, label: value })),
            ]}
            onChange={(tag) => run({ ...request, tag, page: 1 })}
          />
        </>
      )}
      {direct && (
        <Btn
          onClick={() => {
            setInput('')
            run(initial)
          }}
        >
          {t('mods.clearSearch')}
        </Btn>
      )}
      {!idle && (
        <Btn
          disabled={!result && !failure}
          variant="ghost"
          aria-label={t('mods.refresh')}
          onClick={refresh}
        >
          <RefreshIcon busy={manual === 'refresh'} />
        </Btn>
      )}
    </form>
  )
  return (
    <section hidden={!visible} className="workshop">
      {visible && (toolbar ? createPortal(tools, toolbar) : tools)}
      {validation && <p role="alert">{t(validation)}</p>}
      {actionError && !open && (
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
          if (result && visible) workshopScroll(game, event.currentTarget.scrollTop)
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
                  <input
                    type="checkbox"
                    disabled={busy}
                    aria-label={t('workshop.select', { name: item.title })}
                    checked={queue.items.some((choice) => choice.id === item.id)}
                    onChange={(event) =>
                      event.target.checked ? queue.add([item]) : queue.remove(item.id)
                    }
                  />
                  <span aria-hidden="true">
                    <Icon name="check" size={16} />
                  </span>
                </label>
              )}
            <button
              aria-haspopup="dialog"
              className="workshop-show"
              onClick={(event) => {
                trigger.current = event.currentTarget
                setSelected(item)
                setOpen(true)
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
          <Btn
            variant="ghost"
            size="sm"
            disabled={request.page === 1}
            onClick={() => run({ ...request, page: request.page - 1 })}
          >
            {t('workshop.previous')}
          </Btn>
          {t('workshop.pages', { page: request.page, pages })}
          <Btn
            variant="ghost"
            size="sm"
            disabled={request.page >= pages}
            onClick={() => run({ ...request, page: request.page + 1 })}
          >
            {t('workshop.next')}
          </Btn>
        </div>
      )}
      {selected && (!hidden || !shadeHidden) && (
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Portal forceMount>
            <Dialog.Overlay
              forceMount
              hidden={shadeHidden}
              ref={shadeRef}
              className="mods-detail-shade"
            />
            <Dialog.Content
              forceMount
              hidden={hidden}
              ref={drawerRef}
              className="mods-detail"
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                trigger.current?.focus({ preventScroll: true })
              }}
            >
              <div className="mods-detail-head">
                <strong>{t('workshop.tab')}</strong>
                <Dialog.Close className="icon-btn" aria-label={t('common.close')}>
                  <Icon name="x" />
                </Dialog.Close>
              </div>
              <Preview key={selected.preview} item={selected} />
              <Dialog.Title>{selected.title}</Dialog.Title>
              <p>{selected.tags.join(' · ')}</p>
              {!!selected.updated && (
                <p>
                  {t('workshop.updated', {
                    date: new Date(selected.updated * 1000).toLocaleDateString(locale),
                  })}
                </p>
              )}
              <div className="workshop-card-actions">
                {action(selected)}
                {!external && <Btn onClick={() => platform(selected.id)}>{t('workshop.open')}</Btn>}
              </div>
              {actionError && <p role="alert">{actionError}</p>}
              <Dialog.Description className="workshop-description selectable">
                {selected.description || t('workshop.noDescription')}
              </Dialog.Description>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </section>
  )
}
