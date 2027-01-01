import { notify } from '../../../components/ui/toast'
import DeleteMark from '../../../components/ui/DeleteMark'
import { playDeleteMark } from '../../../motion'
import { useRef, useState, useEffect, useCallback } from 'react'
import { logInventory, deleteLogs, exportLog, openLogs, type LogInventory } from '../../../api/logs'
import { useLocale } from '../../../i18n/react'
import Btn from '../../../components/ui/Btn'
import IconButton from '../../../components/ui/IconButton'
import Icon from '../../../components/ui/Icon'
import Segmented from '../../../components/ui/Segmented'
import Checkbox from '../../../components/ui/Checkbox'
import Select from '../../../components/ui/Select'
import LogView from './LogView'

interface Props {
  desktop: boolean
  developerMode: boolean
  days: number
  onDays: (days: number) => void
}

function size(bytes: number): string {
  return bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KiB'
      : (bytes / 1048576).toFixed(1) + ' MiB'
}

/** 日志默认只挂载管理页，离开实时页时由 LogView 解除订阅。 */
export default function LogManagement(props: Props) {
  const { t } = useLocale()
  const [live, setLive] = useState(false)
  return (
    <div className="log-view">
      <header className="settings-panel-heading">
        <h2>{t('logView.title')}</h2>
        {props.developerMode && (
          <Segmented
            label={t('logView.title')}
            value={live ? 'live' : 'manage'}
            options={[
              { value: 'manage', label: t('logView.manage') },
              { value: 'live', label: t('logView.live') },
            ]}
            onChange={(value) => setLive(value === 'live')}
          />
        )}
      </header>
      {props.developerMode && live ? <LogView /> : <Files {...props} />}
    </div>
  )
}

function Files({ desktop, days, onDays }: Props) {
  const { t } = useLocale()
  const [data, setData] = useState<LogInventory>()
  const [selected, setSelected] = useState<string[]>([])
  const deleteMark = useRef<SVGSVGElement>(null)
  const [confirmation, setConfirmation] = useState<{ names: string[]; days?: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const refresh = useCallback(
    async (manual = false) => {
      setSelected([])
      setConfirmation(undefined)
      try {
        setData(await logInventory())
        if (manual) notify(t('toast.logsRefreshed'))
        setError(false)
      } catch (e) {
        setData(undefined)
        setError(true)
        console.warn('日志清单读取失败', e)
      }
    },
    [t],
  )
  useEffect(() => {
    if (desktop) void refresh()
  }, [desktop, refresh])
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(false)
    try {
      await action()
    } catch (e) {
      await refresh()
      setError(true)
      console.warn('日志管理失败', e)
    } finally {
      setBusy(false)
    }
  }
  if (!desktop) return <p>{t('logView.desktop')}</p>
  const files = data?.files ?? []
  function change(value: number) {
    const names = files
      .filter(
        (f) =>
          f.kind === 'archive' &&
          value > 0 &&
          data &&
          Date.parse(data.today) - Date.parse(f.day) >= value * 86400000,
      )
      .map((f) => f.name)
    if (names.length) setConfirmation({ names, days: value })
    else onDays(value)
  }
  return (
    <section className="log-view">
      <div className="log-toolbar">
        <label className="log-keep">
          {t('logView.keep')}{' '}
          <Select
            label={t('logView.keep')}
            disabled={busy || !data || !!confirmation}
            value={String(days)}
            onChange={(value) => change(Number(value))}
            options={[7, 14, 30, 90, 0].map((n) => ({
              value: String(n),
              label: n ? n + ' ' + t('logView.days') : t('logView.forever'),
            }))}
          />
        </label>

        <div className="log-actions">
          <IconButton
            icon="folder"
            tooltipSide="top"
            label={t('logView.folder')}
            disabled={busy}
            onClick={() => void run(openLogs)}
          />
          <IconButton
            icon="refresh"
            tooltipSide="top"
            label={t('logView.refresh')}
            disabled={busy}
            onClick={() => void run(() => refresh(true))}
          />
        </div>
      </div>
      <div className="log-toolbar">
        <span className="log-total">
          {t('logView.total')}{' '}
          <strong>{data ? size(files.reduce((n, f) => n + f.size, 0)) : '—'}</strong>
        </span>
        <Btn
          variant="danger"
          disabled={!selected.length || busy || !!confirmation}
          onClick={() =>
            setConfirmation({
              names: files.filter((f) => selected.includes(f.id)).map((f) => f.name),
            })
          }
        >
          <Icon name="trash" /> {t('logView.remove')} ({selected.length})
        </Btn>
      </div>
      {error && <p role="alert">{t('logView.failed')}</p>}
      {data?.failed && <p role="alert">{t('logView.retry')}</p>}
      {confirmation && (
        <div className="log-confirm" role="alert">
          {confirmation.days === undefined && <DeleteMark ref={deleteMark} />}
          <strong>{t('logView.confirm')}</strong>
          <p>{confirmation.names.join(', ')}</p>
          <div className="log-toolbar">
            <Btn disabled={busy} onClick={() => setConfirmation(undefined)}>
              {t('logView.cancel')}
            </Btn>
            <Btn
              variant="danger"
              disabled={busy}
              onClick={() => {
                if (confirmation.days !== undefined) {
                  onDays(confirmation.days)
                  setConfirmation(undefined)
                } else
                  void run(async () => {
                    await deleteLogs(selected)
                    await playDeleteMark(deleteMark.current)
                    await refresh()
                  })
              }}
            >
              {t('logView.accept')}
            </Btn>
          </div>
        </div>
      )}
      {files.map((f) => (
        <div className="log-file" key={f.id}>
          <Checkbox
            aria-label={f.name}
            disabled={busy || !!confirmation || f.kind !== 'archive'}
            checked={selected.includes(f.id)}
            onChange={(e) =>
              setSelected(
                e.target.checked ? [...selected, f.id] : selected.filter((id) => id !== f.id),
              )
            }
          />
          <div>
            <strong>{f.name}</strong>
            <p>
              {f.day} ·{' '}
              {t(
                f.kind === 'archive'
                  ? 'logView.archive'
                  : f.kind === 'part'
                    ? 'logView.pending'
                    : 'logView.active',
              )}
            </p>
          </div>
          <span className="log-size">{size(f.size)}</span>
          <IconButton
            icon="download"
            label={t('logView.exportFile', { name: f.name })}
            tooltip={t('logView.export')}
            disabled={busy}
            onClick={() => void run(() => exportLog(f.id))}
          />
        </div>
      ))}
    </section>
  )
}
