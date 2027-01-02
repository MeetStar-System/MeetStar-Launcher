import { useModErrorNotice } from './useModErrorNotice'
import PackEmpty from './PackEmpty'
import { BUS_TOPICS, onBusEvent } from '../../api/bus'
import { createPortal } from 'react-dom'
import IconButton from '../../components/ui/IconButton'
import Icon from '../../components/ui/Icon'
import { useLayoutMotion } from '../../motion'
import { ConfirmAction, Contents } from './CollectionDialogs'
import ModalDialog from '../../components/ui/ModalDialog'
import CollectionAuthor from './CollectionAuthor'
import CollectionVersions, { type Versions, type Release } from './CollectionVersions'
import type { LocalSettings } from './CollectionSettings'
import CollectionRequirements, { type Requirements, validVersion } from './CollectionRequirements'
import { useState, useEffect, useRef, useEffectEvent } from 'react'
import { invokeCommand } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import Input from '../../components/ui/Input'
import Checkbox from '../../components/ui/Checkbox'
import LoadingBar from '../../components/ui/LoadingBar'
import { notify } from '../../components/ui/toast'
import './Collections.css'

type Info = Partial<Requirements> & {
  coverHash?: string
  id: string
  name: string
  version: string
  author: string
  description: string
  defaultPackId: string
}
type Row = {
  id: string
  name: string
  mods: string[]
  modified: boolean
  cached: boolean
  locked: boolean
  origin: null | { info: Info; preset: string; settings?: LocalSettings; versions?: Versions }
}
type Catalog = { covers?: Record<string, string>; digest: string; rows: Row[] }
type Bundle = {
  cover?: string
  offline?: { token: string; bytes: number; count: number }
  info: Info
  packs: { id: string; name: string; mods: string[]; locks: Record<string, string> | null }[]
}
type Props = {
  actions?: HTMLDivElement | null
  exportPack?: string
  game: string
  locked: boolean
  perform: (fn: () => Promise<void>) => Promise<void>
  apply: (name: string) => void
  edit: (name: string) => void
  installed: Set<string>
  available?: Map<string, string>
}

export default function Collections({
  actions,
  exportPack,
  game,
  locked,
  perform,
  apply,
  edit,
  installed,
  available,
}: Props) {
  const { t } = useLocale()
  const [author, setAuthor] = useState<string>()
  const [catalog, setCatalog] = useState<Catalog>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [preview, setPreview] = useState<Bundle>()
  const versionTrigger = useRef<HTMLButtonElement>(null)
  const exportTrigger = useRef<HTMLButtonElement>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [offline, setOffline] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  const [releases, setReleases] = useState<Release[]>()
  const [transfer, setTransfer] = useState<Release>()
  const [received, setReceived] = useState<number>()
  const stopped = useRef(false)
  const progressGeneration = useRef(0)
  const progressOff = useRef<(() => void) | undefined>(undefined)
  useEffect(
    () => () => {
      progressGeneration.current++
      progressOff.current?.()
      progressOff.current = undefined
    },
    [game],
  )
  const [stopping, setStopping] = useState(false)
  const [task, setTask] = useState('')
  const [detail, setDetail] = useState('')
  const layout = useLayoutMotion(
    !!catalog && !detail && author === undefined,
    ':scope > [data-layout-key]',
    Infinity,
    true,
  )
  const [cover, setCover] = useState<string>()
  const [requirements, setRequirements] = useState<Requirements>({
    gameVersion: '',
    requiredDlc: [],
  })
  function pick() {
    void perform(async () => {
      try {
        const result = await invokeCommand<string | null>('collections', {
          game,
          request: { action: 'pickCover' },
        })
        if (result) {
          setCover(result)
          setFailed(false)
        }
      } catch {
        setFailed(true)
      }
    })
  }
  const [form, setForm] = useState({
    id: '',
    name: '',
    version: '1.0.0',
    author: '',
    description: '',
  })
  const missingPack = useEffectEvent(() => notify(t('mods.packGone')))
  useEffect(() => {
    let alive = true
    invokeCommand<Catalog>('collections', { game, request: { action: 'list' } }).then(
      (result) => {
        if (!alive) return
        setCatalog(result)
        const row = result.rows.find((row) => row.name === exportPack)
        if (row) {
          setIds([row.id])
          setForm((prev) => ({ ...prev, name: row.name }))
          setExporting(true)
        } else if (exportPack) missingPack()
      },
      () => {
        if (alive) setFailed(true)
      },
    )
    return () => {
      alive = false
    }
  }, [game, retry, exportPack])
  const pending = preview?.offline?.token
  useEffect(
    () => () => {
      if (pending && task === 'download')
        void invokeCommand('collections', {
          game,
          request: { action: 'discard', token: pending },
        }).catch(() => {})
    },
    [game, pending, task],
  )
  function stopDownload() {
    if (!transfer) return
    setStopping(true)
    stopped.current = true
    void invokeCommand('collections', {
      game,
      request: { action: 'transfer', hash: transfer.sha256, cancel: true },
    }).catch(() => {})
  }
  function cancel() {
    setReleases(undefined)
    setTask('')
    setDetail('')
    setPreview(undefined)
    setVersionsOpen(false)
    setFailed(false)
    setExporting(false)
    setIds([])
    setOffline(false)
  }
  function run(action: string, params: object = {}) {
    const download =
      action === 'check' && 'download' in params
        ? releases?.find((r) => r.sha256 === params.download)
        : undefined
    if (action !== 'install') setTask(download ? 'download' : action)
    if (download) {
      stopped.current = false
      setStopping(false)
      setReceived(undefined)
      setTransfer(download)
    }
    if (action === 'check' && !('download' in params)) setReleases(undefined)
    void perform(async () => {
      setFailed(false)
      let unlisten: (() => void) | undefined
      try {
        if (download) {
          const generation = ++progressGeneration.current
          unlisten = await onBusEvent<{ hash: string; received: number }>(
            BUS_TOPICS.COLLECTIONS_PROGRESS,
            (event) => {
              if (
                generation === progressGeneration.current &&
                event.hash === download.sha256 &&
                !stopped.current
              )
                setReceived((previous) => Math.max(previous ?? 0, event.received))
            },
            true,
          ).catch((error) => {
            console.warn('订阅整合包进度失败', error)
            return undefined
          })
          if (generation !== progressGeneration.current) {
            unlisten?.()
            return
          }
          progressOff.current = unlisten
          if (stopped.current) return
        }
        const result = await invokeCommand<Catalog | Bundle | { releases: Release[] } | null>(
          'collections',
          {
            game,
            request: { action, digest: catalog?.digest, ...params },
          },
        )
        if (!result) return
        if (download && stopped.current) {
          if ('packs' in result && result.offline)
            void invokeCommand('collections', {
              game,
              request: { action: 'discard', token: result.offline.token },
            }).catch(() => {})
          return
        }
        if ('releases' in result) {
          setReleases(result.releases)
          return
        }
        if ('packs' in result) {
          setVersionsOpen(false)
          setPreview(result)
          return
        }
        setCatalog(result)
        if (action === 'source') {
          setReleases(undefined)
          notify(t('collections.sourceSaved'))
          return
        }
        if (action === 'settings') {
          notify(t('collections.settingsSaved'))
          return
        }
        if (action === 'export') notify(t('collections.done'))
        if (action === 'copy') notify(t('collections.copied'))
        cancel()
      } catch {
        if (!download || !stopped.current) setFailed(true)
      } finally {
        if (unlisten && progressOff.current === unlisten) {
          unlisten()
          progressOff.current = undefined
        }
        if (download) setTransfer(undefined)
      }
    })
  }
  const failureMessage = failed
    ? t(
        task === 'source'
          ? 'collections.sourceFailed'
          : task === 'check'
            ? 'collections.checkFailed'
            : task === 'download'
              ? 'collections.downloadFailed'
              : task === 'history'
                ? 'collections.historyFailed'
                : 'collections.failed',
      )
    : null
  useModErrorNotice(game, failureMessage)
  const error = failed && (
    <div role="alert">
      {failureMessage}{' '}
      <Btn
        disabled={locked}
        onClick={() => {
          cancel()
          setFailed(false)
          setCatalog(undefined)
          setRetry((n) => n + 1)
        }}
      >
        {t('collections.retry')}
      </Btn>
    </div>
  )
  if (!catalog) return error || <LoadingBar label={t('common.loading')} width={320} />
  const groups = new Map<string, Row[]>()
  for (const row of catalog.rows) {
    if (!row.origin) continue
    const id = row.origin.info.id
    groups.set(id, [...(groups.get(id) ?? []), row])
  }
  function missing(mods: string[]) {
    const count = mods.filter((id) => !installed.has(id)).length
    return count ? t('collections.missing', { count }) : null
  }
  const selectedLocks = catalog.rows.filter((r) => ids.includes(r.id) && r.locked && r.mods.length)
  const canEmbed = selectedLocks.length > 0 && selectedLocks.every((r) => r.cached)
  function install(value: Bundle) {
    const { offline: payload, ...bundle } = value
    run('install', payload ? { bundle, token: payload.token } : { bundle })
  }
  const old = preview ? groups.get(preview.info.id) : undefined
  function closePreview() {
    if (locked) return
    setPreview(undefined)
    setFailed(false)
    setVersionsOpen(!!detail)
  }
  const back = (
    <Btn disabled={locked} onClick={preview ? closePreview : cancel}>
      {t('common.cancel')}
    </Btn>
  )
  const status = (
    <>
      {' '}
      {error}
      {locked && (
        <LoadingBar
          label={t(
            task === 'download'
              ? 'collections.downloading'
              : task === 'check'
                ? 'collections.checking'
                : 'common.loading',
          )}
          width={320}
        />
      )}
      {transfer && (
        <div className="collection-status">
          <span>
            {t('collections.downloading')} · {((received ?? 0) / 1048576).toFixed(2)} /{' '}
            {(transfer.size / 1048576).toFixed(2)} MiB
          </span>
          <Btn disabled={stopping} onClick={stopDownload}>
            {t('common.cancel')}
          </Btn>
        </div>
      )}
    </>
  )
  const toolbar = (
    <>
      <IconButton
        label={t('author.title')}
        icon="folder"
        disabled={locked}
        onClick={() => setAuthor('')}
      />
      <IconButton
        label={t('workspace.create')}
        icon="plus"
        disabled={locked}
        onClick={() => setAuthor('@new')}
      />
      <Btn variant="primary" disabled={locked} onClick={() => run('preview')}>
        <Icon name="download" />
        {t('collections.install')}
      </Btn>
    </>
  )
  return (
    <div className="collections">
      {!versionsOpen && !preview && !exporting && status}
      {author !== undefined ? (
        <CollectionAuthor
          game={game}
          seed={author}
          back={() => setAuthor(undefined)}
          sources={catalog.rows}
          available={available ?? new Map(Array.from(installed, (id) => [id, id]))}
          locked={locked}
          perform={perform}
        />
      ) : (
        <>
          {preview && (
            <ModalDialog
              open={true}
              title={t('collections.install')}
              width={660}
              onClose={closePreview}
              footer={
                <>
                  {back}
                  <Btn variant="primary" disabled={locked} onClick={() => install(preview)}>
                    {t(
                      task === 'history'
                        ? 'collections.restoreConfirm'
                        : task === 'download'
                          ? 'collections.updateConfirm'
                          : 'collections.confirm',
                    )}
                  </Btn>
                </>
              }
            >
              <div className="collections">
                {status}
                {preview.cover && (
                  <img
                    className="collection-cover"
                    alt=""
                    src={'data:image/jpeg;base64,' + preview.cover}
                  />
                )}
                <h2>
                  {preview.info.name} · {old && old[0].origin?.info.version + ' → '}
                  {preview.info.version}
                </h2>
                <p>
                  {preview.info.id} · {preview.info.author} {preview.info.description}
                </p>
                <p>
                  {preview.offline
                    ? t('collections.payload', {
                        count: preview.offline.count,
                        size: (preview.offline.bytes / 1048576).toFixed(2),
                      })
                    : t('collections.notice')}
                </p>
                <CollectionRequirements game={game} value={preview.info} />
                {old && <p>{t('collections.keep')}</p>}
                {preview.packs.map((p) => {
                  const previous = old?.find((r) => r.origin?.preset === p.id)
                  return (
                    <div className="collection-row" key={p.id}>
                      <span>
                        {p.name} {p.id === preview.info.defaultPackId && t('collections.default')} ·{' '}
                        {t('mods.packSize', { count: p.mods.length })}{' '}
                        {preview.offline && p.locks ? t('collections.included') : missing(p.mods)}{' '}
                        {p.locks && t('mods.locked')}
                      </span>
                      <Contents
                        name={p.name + ' - ' + preview.info.version}
                        mods={p.mods}
                        available={available}
                        previous={
                          previous && {
                            name: previous.name + ' - ' + old?.[0].origin?.info.version,
                            mods: previous.mods,
                          }
                        }
                      />
                    </div>
                  )
                })}
                {old
                  ?.filter((r) => !preview.packs.some((p) => p.id === r.origin?.preset))
                  .map((r) => (
                    <p key={r.id}>
                      {t('collections.removed')} · {r.name}
                    </p>
                  ))}
              </div>
            </ModalDialog>
          )}
          <ModalDialog
            open={exporting}
            originRef={exportTrigger}
            title={t('collections.export')}
            width={660}
            onClose={() => {
              if (!locked) cancel()
            }}
            footer={
              <>
                {back}
                <Btn
                  variant="primary"
                  disabled={
                    locked ||
                    !validVersion(requirements.gameVersion) ||
                    !ids.length ||
                    !form.name.trim() ||
                    !form.version.trim() ||
                    !/^[a-zA-Z0-9_-]{1,64}$/.test(form.id)
                  }
                  onClick={() =>
                    run('export', {
                      ids,
                      offline: offline && canEmbed,
                      cover,
                      info: { ...form, ...requirements, defaultPackId: ids[0] },
                    })
                  }
                >
                  {t('collections.export')}
                </Btn>
              </>
            }
          >
            <div className="collections">
              {status}
              {cover && (
                <img className="collection-cover" alt="" src={'data:image/jpeg;base64,' + cover} />
              )}
              <header>
                <Btn disabled={locked} onClick={pick}>
                  {t('collections.pickCover')}
                </Btn>
                {cover && (
                  <Btn disabled={locked} onClick={() => setCover(undefined)}>
                    {t('collections.clearCover')}
                  </Btn>
                )}
              </header>
              <div className="collection-fields">
                {(['id', 'name', 'version', 'author', 'description'] as const).map((k) => (
                  <label key={k}>
                    {t(`collections.${k}`)}
                    <Input
                      disabled={locked}
                      value={form[k]}
                      onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              <CollectionRequirements
                game={game}
                value={requirements}
                change={setRequirements}
                locked={locked}
              />
              <p>{t('collections.choose')}</p>
              {catalog.rows.map((r) => (
                <label className="collection-row" key={r.id}>
                  <Checkbox
                    checked={ids.includes(r.id)}
                    disabled={locked}
                    onChange={(e) => {
                      setOffline(false)
                      setIds(e.target.checked ? [...ids, r.id] : ids.filter((id) => id !== r.id))
                    }}
                  />
                  {r.name} {r.locked && t('mods.locked')}{' '}
                  {ids[0] === r.id && t('collections.default')}
                </label>
              ))}
              <label className="collection-row">
                <Checkbox
                  disabled={locked || !canEmbed}
                  checked={offline && canEmbed}
                  onChange={(e) => setOffline(e.target.checked)}
                />
                {t('collections.embed')}
              </label>
              <p>{t(canEmbed ? 'collections.embedHint' : 'collections.lockHint')}</p>
            </div>
          </ModalDialog>
          {detail ? (
            <header>
              <Btn disabled={locked} onClick={cancel}>
                {t('collections.back')}
              </Btn>
            </header>
          ) : actions ? (
            createPortal(toolbar, actions)
          ) : (
            <footer>{toolbar}</footer>
          )}
          <div ref={layout} className={detail ? 'collections-detail' : 'mods-cards'}>
            {!groups.size && <PackEmpty message={t('collections.empty')} />}
            {Array.from(groups, ([id, rows]) => {
              if (detail && detail !== id) return null
              const info = rows[0].origin!.info
              const art = info.coverHash && catalog.covers?.[info.coverHash]
              const preset = rows.find((r) => r.origin?.preset === info.defaultPackId) ?? rows[0]
              if (!detail)
                return (
                  <article className="mods-pack-card" key={id} data-layout-key={id}>
                    {!art && <Icon name="package" size={32} />}
                    {art && (
                      <img
                        className="collection-cover"
                        data-small="true"
                        alt=""
                        src={'data:image/jpeg;base64,' + art}
                      />
                    )}
                    <div className="mods-card-info">
                      <h2 title={info.name}>{info.name}</h2>
                      <div className="mods-row-meta">
                        {[info.version, info.author].filter(Boolean).join(' / ')}
                      </div>
                      <small>
                        {preset.name} ({t('mods.packSize', { count: preset.mods.length })}){' '}
                        {preset.cached ? t('collections.cached') : missing(preset.mods)}
                      </small>
                    </div>
                    <div className="mods-card-actions">
                      <IconButton
                        icon="file-export"
                        label={t('collections.export') + ' · ' + info.name}
                        disabled={locked}
                        onClick={(e) => {
                          exportTrigger.current = e.currentTarget
                          setForm({
                            id: info.id,
                            name: info.name,
                            version: info.version,
                            author: info.author,
                            description: info.description,
                          })
                          setCover(art || undefined)
                          setRequirements({
                            gameVersion: info.gameVersion ?? '',
                            requiredDlc: info.requiredDlc ?? [],
                          })
                          setIds([
                            preset.id,
                            ...rows.filter((row) => row !== preset).map((row) => row.id),
                          ])
                          setExporting(true)
                        }}
                      />
                      <Btn disabled={locked} onClick={() => setDetail(id)}>
                        {t('collections.details')}
                      </Btn>
                      <Btn variant="primary" disabled={locked} onClick={() => apply(preset.name)}>
                        {t('collections.use')}
                      </Btn>
                    </div>
                  </article>
                )
              return (
                <section key={id}>
                  {art && (
                    <img
                      className="collection-cover"

                      alt=""
                      src={'data:image/jpeg;base64,' + art}
                    />
                  )}
                  <header>
                    <h2>
                      {info.name} · {info.version}
                    </h2>

                    <Btn
                      ref={versionTrigger}
                      disabled={locked}
                      onClick={() => {
                        setFailed(false)
                        setVersionsOpen(true)
                      }}
                    >
                      {t('collections.versions')}
                    </Btn>
                    <Btn disabled={locked} onClick={() => setAuthor(id)}>
                      {t('author.fromInstalled')}
                    </Btn>
                    <ConfirmAction
                      disabled={locked}
                      label={t('collections.remove')}
                      description={t('collections.removeHint', { name: info.name })}
                      onConfirm={() => run('remove', { id })}
                    />
                  </header>
                  <p>
                    {info.id} · {info.author} {info.description}
                  </p>
                  <ModalDialog
                    open={versionsOpen}
                    originRef={versionTrigger}
                    title={t('collections.versions') + ' - ' + info.version}
                    width={620}
                    onClose={() => {
                      if (!locked) {
                        setVersionsOpen(false)
                        setFailed(false)
                      }
                    }}
                  >
                    <div className="collections">
                      {versionsOpen && status}
                      <CollectionVersions
                        key={rows[0].origin?.versions?.source ?? ''}
                        versions={rows[0].origin?.versions}
                        locked={locked}
                        releases={releases}
                        run={(action, params) => run(action, { id, ...params })}
                      />
                    </div>
                  </ModalDialog>
                  <CollectionRequirements
                    game={game}
                    value={info}
                    locked={locked}
                    editor={{
                      saved: rows[0].origin?.settings,
                      save: (settings) => run('settings', { id, settings }),
                    }}
                  />
                  {rows.map((r) => (
                    <div key={r.id} className="collection-row">
                      <span>
                        {r.name}{' '}
                        {r.origin?.preset === info.defaultPackId && t('collections.default')}{' '}
                        {r.modified && t('collections.edited')}
                        <small>
                          {t('mods.packSize', { count: r.mods.length })}{' '}
                          {r.cached ? t('collections.cached') : missing(r.mods)}
                        </small>
                      </span>
                      <Contents name={r.name} mods={r.mods} available={available} />
                      <Btn disabled={locked} onClick={() => run('copy', { id: r.id })}>
                        {t('collections.copy')}
                      </Btn>
                      <Btn disabled={locked} onClick={() => edit(r.name)}>
                        {t('collections.edit')}
                      </Btn>
                      <Btn variant="primary" disabled={locked} onClick={() => apply(r.name)}>
                        {t('collections.use')}
                      </Btn>
                    </div>
                  ))}
                </section>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
