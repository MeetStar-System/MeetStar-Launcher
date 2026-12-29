import { useState, useEffect, useCallback } from 'react'
import { logInventory, deleteLogs, exportLog, openLogs, type LogInventory } from '../../api/logs'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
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
          <div className="log-toolbar">
            {[false, true].map((value) => (
              <Btn key={String(value)} aria-pressed={live === value} onClick={() => setLive(value)}>
                {t(value ? 'logView.live' : 'logView.manage')}
              </Btn>
            ))}
          </div>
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
  const [confirmation, setConfirmation] = useState<{ names: string[]; days?: number }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const refresh = useCallback(async () => {
    setSelected([])
    setConfirmation(undefined)
    try {
      setData(await logInventory())
      setError(false)
    } catch (e) {
      setData(undefined)
      setError(true)
      console.warn('日志清单读取失败', e)
    }
  }, [])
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
    <section className="settings-card log-view">
      <div className="log-toolbar">
        <label>
          {t('logView.keep')}{' '}
          <select
            className="log-level"
            disabled={busy || !data || !!confirmation}
            value={days}
            onChange={(e) => change(Number(e.target.value))}
          >
            {[7, 14, 30, 90, 0].map((n) => (
              <option key={n} value={n}>
                {n ? n + ' ' + t('logView.days') : t('logView.forever')}
              </option>
            ))}
          </select>
        </label>
        <span className="log-total">
          {t('logView.total')} {size(files.reduce((n, f) => n + f.size, 0))}
        </span>
        <Btn disabled={busy} onClick={() => void run(openLogs)}>
          {t('logView.folder')}
        </Btn>
        <Btn disabled={busy} onClick={() => void run(refresh)}>
          {t('logView.refresh')}
        </Btn>
        <Btn
          disabled={!selected.length || busy || !!confirmation}
          onClick={() =>
            setConfirmation({
              names: files.filter((f) => selected.includes(f.id)).map((f) => f.name),
            })
          }
        >
          {t('logView.remove')} ({selected.length})
        </Btn>
      </div>
      {error && <p role="alert">{t('logView.failed')}</p>}
      {data?.failed && <p role="alert">{t('logView.retry')}</p>}
      {confirmation && (
        <div className="log-confirm" role="alert">
          <strong>{t('logView.confirm')}</strong>
          <p>{confirmation.names.join(', ')}</p>
          <div className="log-toolbar">
            <Btn disabled={busy} onClick={() => setConfirmation(undefined)}>
              {t('logView.cancel')}
            </Btn>
            <Btn
              disabled={busy}
              onClick={() => {
                if (confirmation.days !== undefined) {
                  onDays(confirmation.days)
                  setConfirmation(undefined)
                } else
                  void run(async () => {
                    await deleteLogs(selected)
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
          <input
            type="checkbox"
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
          <span>{size(f.size)}</span>
          <Btn size="sm" disabled={busy} onClick={() => void run(() => exportLog(f.id))}>
            {t('logView.export')}
          </Btn>
        </div>
      ))}
    </section>
  )
}
