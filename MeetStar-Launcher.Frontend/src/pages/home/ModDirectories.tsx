import { useEffect, useRef, useState } from 'react'
import { modPaths, type ModPathAction, type ModPaths } from '../../api/mods'
import { IpcError } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import { errorCodeToKey } from '../../i18n/errorKeys'
import Btn from '../../components/ui/Btn'
import IconButton from '../../components/ui/IconButton'
import Icon from '../../components/ui/Icon'
import ModalDialog from '../../components/ui/ModalDialog'
import Select from '../../components/ui/Select'
import RefreshIcon from '../../components/ui/RefreshIcon'
import './ModDirectories.css'

interface Props {
  game: string
  canMigrate: boolean
  saving: boolean
  onBusy: (value: boolean) => void
}

function message(error: unknown): string {
  return (error instanceof IpcError && errorCodeToKey(error.code)) || 'error.actionFailed'
}

/** 当前游戏的扫描目录和安装位置。切换失败时保留上次读取的路径。 */
export default function ModDirectories({ game, canMigrate, saving, onBusy }: Props) {
  const { t, locale } = useLocale()
  const [state, setState] = useState<ModPaths>()
  const [action, setAction] = useState<ModPathAction>()
  const [error, setError] = useState<string>()
  const [progress, setProgress] = useState(0)
  const [proposal, setProposal] = useState<{
    target: string | null
    preview: NonNullable<ModPaths['preview']>
  }>()
  const pending = useRef(false)
  useEffect(() => {
    let stale = false
    void modPaths(game, { kind: 'list' })
      .then((result) => {
        if (!stale) setState(result)
      })
      .catch((reason) => {
        if (!stale) setError(message(reason))
      })
    return () => {
      stale = true
    }
  }, [game])

  async function run(next: ModPathAction) {
    if (pending.current || saving) return
    pending.current = true
    setAction(next)
    setError(undefined)
    setProgress(0)
    onBusy(true)
    try {
      const result = await modPaths(game, next, next.kind === 'migrate' ? setProgress : undefined)
      setState(result)
      if (next.kind === 'preview' && result.preview)
        setProposal({ target: next.target, preview: result.preview })
      else setProposal(undefined)
    } catch (reason) {
      setProposal(undefined)
      setError(message(reason))
    } finally {
      pending.current = false
      setAction(undefined)
      onBusy(false)
    }
  }
  const busy = !!action || saving || (!state && !error)
  const preview = proposal?.preview
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const size = (bytes: number) =>
    bytes < 1024
      ? number.format(bytes) + ' B'
      : bytes < 1048576
        ? number.format(bytes / 1024) + ' KiB'
        : bytes < 1073741824
          ? number.format(bytes / 1048576) + ' MiB'
          : number.format(bytes / 1073741824) + ' GiB'
  const install = state?.directories.install
  const moving = action?.kind === 'migrate'
  const locations = state
    ? [
        { path: state.defaultDir, kind: 'default' },
        ...state.directories.roots.map((path) => ({ path, kind: 'extra' })),
        ...state.workshop.map((path) => ({ path, kind: 'workshop' })),
      ]
    : []
  return (
    <section className="mod-directories" aria-labelledby="mod-directories-title">
      <header className="mod-directories-heading">
        <h2 id="mod-directories-title">{t('modPaths.title')}</h2>
        <Btn variant="ghost" disabled={busy} onClick={() => void run({ kind: 'list' })}>
          <RefreshIcon busy={action?.kind === 'list'} />
          {t('modPaths.scan')}
        </Btn>
        <Btn disabled={busy} onClick={() => void run({ kind: 'add' })}>
          <Icon name="folder" size={15} />
          {t('modPaths.add')}
        </Btn>
      </header>
      <div className="preferences-panel" aria-busy={busy}>
        {!state && !error && <p role="status">{t('modPaths.scanning')}</p>}
        {state && (
          <>
            <div className="mod-location">
              <div className="mod-path-copy">
                <h3>{t('modPaths.install')}</h3>
                <p>{t(canMigrate ? 'modPaths.hint' : 'modPaths.locked')}</p>
              </div>
              <div className="mod-path-select">
                <Select
                  label={t('modPaths.install')}
                  disabled={busy || !canMigrate || !state.directories.roots.length}
                  value={install ?? ''}
                  options={[
                    { value: '', label: t('modPaths.default') },
                    ...state.directories.roots.map((path) => ({ value: path, label: path })),
                  ]}
                  onChange={(path) => void run({ kind: 'preview', target: path || null })}
                />
              </div>
            </div>
            {locations.map(({ path, kind }) => (
              <div className="mod-location" key={path}>
                <div className="mod-path-copy">
                  <h3>
                    {t('modPaths.' + kind)}
                    {(install ?? state.defaultDir) === path && <span>{t('modPaths.current')}</span>}
                  </h3>
                  <p className="selectable">{path}</p>
                </div>
                <div className="mod-path-buttons">
                  <IconButton
                    icon="folder"
                    tooltipSide="top"
                    tooltip={t('modPaths.open')}
                    disabled={busy}
                    label={t('modPaths.openPath', { path })}
                    onClick={() => void run({ kind: 'open', path })}
                  />
                  {kind === 'extra' && (
                    <IconButton
                      icon="x"
                      tooltipSide="top"
                      tooltip={t('modPaths.remove')}
                      danger
                      disabled={busy || install === path}
                      label={t('modPaths.removePath', { path })}
                      onClick={() => void run({ kind: 'remove', path })}
                    />
                  )}
                </div>
              </div>
            ))}
            {state.count !== null && (
              <p role="status">{t('modPaths.count', { count: state.count })}</p>
            )}
            {state.directories.roots.length > 0 && <p>{t('modPaths.keep')}</p>}
            {state.warnings.length > 0 && (
              <div role="alert">
                {state.warnings.map((warning, i) => (
                  <p key={i}>{warning}</p>
                ))}
              </div>
            )}
          </>
        )}
        {action?.kind === 'preview' && <p role="status">{t('modPaths.checking')}</p>}
        {error && <p role="alert">{t(error)}</p>}
      </div>
      <ModalDialog
        compact
        open={!!proposal}
        title={t('modPaths.confirm')}
        icon="folder"
        onClose={() => {
          if (!moving) setProposal(undefined)
        }}
        footer={
          proposal && (
            <>
              <Btn data-dialog-cancel disabled={moving} onClick={() => setProposal(undefined)}>
                {t('common.cancel')}
              </Btn>
              <Btn
                variant="primary"
                disabled={
                  moving || !canMigrate || proposal.preview.bytes > proposal.preview.available
                }
                onClick={() =>
                  void run({
                    kind: 'migrate',
                    target: proposal.target,
                    token: proposal.preview.token,
                  })
                }
              >
                {t('modPaths.apply')}
              </Btn>
            </>
          )
        }
      >
        {preview && (
          <div className="mod-path-preview">
            <p>{t('modPaths.from', { path: preview.source })}</p>
            <p>{t('modPaths.to', { path: preview.destination })}</p>
            <strong>
              {t('modPaths.summary', {
                count: preview.names.length,
                size: size(preview.bytes),
                free: size(preview.available),
              })}
            </strong>
            {preview.names.length > 0 && (
              <ul>
                {preview.names.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            )}
            <p>{t('modPaths.scope')}</p>
            {preview.bytes > preview.available && <p role="alert">{t('modPaths.space')}</p>}
            {moving && (
              <strong role="status">
                {progress === preview.bytes
                  ? t('modPaths.verifying')
                  : t('modPaths.moving', { done: size(progress), total: size(preview.bytes) })}
              </strong>
            )}
          </div>
        )}
      </ModalDialog>
    </section>
  )
}
