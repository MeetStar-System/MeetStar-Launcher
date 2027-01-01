import { useState, useEffect } from 'react'
import { invokeCommand } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import Input from '../../components/ui/Input'
import Checkbox from '../../components/ui/Checkbox'
import LoadingBar from '../../components/ui/LoadingBar'
import { notify } from '../../components/ui/toast'
import './Collections.css'

type Info = {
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
  origin: null | { info: Info; preset: string }
}
type Catalog = { digest: string; rows: Row[] }
type Bundle = {
  offline?: { token: string; bytes: number; count: number }
  info: Info
  packs: { id: string; name: string; mods: string[]; locks: Record<string, string> | null }[]
}
type Props = {
  game: string
  locked: boolean
  perform: (fn: () => Promise<void>) => Promise<void>
  apply: (name: string) => void
  edit: (name: string) => void
  installed: Set<string>
}

export default function Collections({ game, locked, perform, apply, edit, installed }: Props) {
  const { t } = useLocale()
  const [catalog, setCatalog] = useState<Catalog>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const [preview, setPreview] = useState<Bundle>()
  const [remove, setRemove] = useState('')
  const [exporting, setExporting] = useState(false)
  const [offline, setOffline] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  const [form, setForm] = useState({
    id: '',
    name: '',
    version: '1.0.0',
    author: '',
    description: '',
  })
  useEffect(() => {
    let alive = true
    invokeCommand<Catalog>('collections', { game, request: { action: 'list' } }).then(
      (result) => {
        if (alive) setCatalog(result)
      },
      () => {
        if (alive) setFailed(true)
      },
    )
    return () => {
      alive = false
    }
  }, [game, retry])
  function cancel() {
    setPreview(undefined)
    setRemove('')
    setExporting(false)
    setIds([])
    setOffline(false)
  }
  function run(action: string, params: object = {}) {
    void perform(async () => {
      setFailed(false)
      try {
        const result = await invokeCommand<Catalog | Bundle | null>('collections', {
          game,
          request: { action, digest: catalog?.digest, ...params },
        })
        if (!result) return
        if ('packs' in result) {
          setPreview(result)
          return
        }
        setCatalog(result)
        if (action === 'export') notify(t('collections.done'))
        if (action === 'copy') notify(t('collections.copied'))
        cancel()
      } catch {
        setFailed(true)
      }
    })
  }
  const error = failed && (
    <div role="alert">
      {t('collections.failed')}{' '}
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
  const back = (
    <Btn disabled={locked} onClick={cancel}>
      {t('common.cancel')}
    </Btn>
  )
  return (
    <div className="collections">
      {error}
      {locked && <LoadingBar label={t('common.loading')} width={320} />}
      {preview ? (
        <section>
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
          {old && <p>{t('collections.keep')}</p>}
          {preview.packs.map((p) => {
            const previous = old?.find((r) => r.origin?.preset === p.id)
            return (
              <details key={p.id}>
                <summary>
                  {p.name} {p.id === preview.info.defaultPackId && t('collections.default')} ·{' '}
                  {t('mods.packSize', { count: p.mods.length })}{' '}
                  {preview.offline && p.locks ? t('collections.included') : missing(p.mods)}{' '}
                  {p.locks && t('mods.locked')}
                </summary>
                {previous && (
                  <p>
                    {previous.name} · {previous.mods.join(' → ')}
                  </p>
                )}
                <p>{p.mods.join(' → ')}</p>
              </details>
            )
          })}
          {old
            ?.filter((r) => !preview.packs.some((p) => p.id === r.origin?.preset))
            .map((r) => (
              <p key={r.id}>
                {t('collections.removed')} · {r.name}
              </p>
            ))}
          <footer>
            {back}
            <Btn variant="primary" disabled={locked} onClick={() => install(preview)}>
              {t('collections.confirm')}
            </Btn>
          </footer>
        </section>
      ) : exporting ? (
        <section>
          <h2>{t('collections.export')}</h2>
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
              {r.name} {r.locked && t('mods.locked')} {ids[0] === r.id && t('collections.default')}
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
          <footer>
            {back}
            <Btn
              variant="primary"
              disabled={
                locked ||
                !ids.length ||
                !form.name.trim() ||
                !form.version.trim() ||
                !/^[a-zA-Z0-9_-]{1,64}$/.test(form.id)
              }
              onClick={() =>
                run('export', {
                  ids,
                  offline: offline && canEmbed,
                  info: { ...form, defaultPackId: ids[0] },
                })
              }
            >
              {t('collections.export')}
            </Btn>
          </footer>
        </section>
      ) : (
        <>
          <footer>
            <Btn disabled={locked || !catalog.rows.length} onClick={() => setExporting(true)}>
              {t('collections.export')}
            </Btn>
            <Btn variant="primary" disabled={locked} onClick={() => run('preview')}>
              {t('collections.install')}
            </Btn>
          </footer>
          {!groups.size && <div className="mods-pack-empty">{t('collections.empty')}</div>}
          {Array.from(groups, ([id, rows]) => {
            const info = rows[0].origin!.info
            return (
              <section key={id}>
                <header>
                  <h2>
                    {info.name} · {info.version}
                  </h2>
                  <Btn disabled={locked} onClick={() => setRemove(id)}>
                    {t('collections.remove')}
                  </Btn>
                </header>
                <p>
                  {info.id} · {info.author} {info.description}
                </p>
                {remove === id ? (
                  <>
                    <p>{t('collections.keep')}</p>
                    <footer>
                      {back}
                      <Btn disabled={locked} onClick={() => run('remove', { id })}>
                        {t('common.confirm')}
                      </Btn>
                    </footer>
                  </>
                ) : (
                  rows.map((r) => (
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
                      <Btn disabled={locked} onClick={() => run('copy', { id: r.id })}>
                        {t('collections.copy')}
                      </Btn>
                      <Btn disabled={locked} onClick={() => edit(r.name)}>
                        {t('collections.edit')}
                      </Btn>
                      <Btn disabled={locked} onClick={() => apply(r.name)}>
                        {t('collections.use')}
                      </Btn>
                    </div>
                  ))
                )}
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
