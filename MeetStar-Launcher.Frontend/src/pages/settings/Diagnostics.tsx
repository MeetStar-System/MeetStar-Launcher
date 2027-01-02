import { useEffect, useRef, useState } from 'react'
import { inspect, diagnosticAction, onReport, type Report } from '../../api/diagnostics'
import { useLocale } from '../../i18n/react'
import { notify } from '../../components/ui/toast'
import Btn from '../../components/ui/Btn'
import ModalDialog from '../../components/ui/ModalDialog'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import type { LauncherApp } from '../../types'
import './Diagnostics.css'

/** 复用在调试窗口及普通模式下的错误通知。 */
export default function Diagnostics({ game }: { game: LauncherApp }) {
  const { t } = useLocale()
  const [report, setReport] = useState<Report | null>(null)
  const [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const alive = useRef(false)
  const { name, instanceId, executablePath } = game
  useEffect(() => {
    let disposed = false
    alive.current = true
    let stop: (() => void) | undefined
    const target = { name, instanceId, executablePath }
    function accept(next: Report) {
      if (disposed || (instanceId ? next.instanceId !== instanceId : next.name !== name)) return
      setReport((old) =>
        old && old.instanceId === next.instanceId && old.revision >= next.revision ? old : next,
      )
    }
    async function start() {
      setBusy(true)
      setFailed(false)
      try {
        const off = await onReport(accept)
        if (disposed) return off()
        stop = off
        const cached = await inspect(target, false)
        if (disposed) return
        if (cached) accept(cached)
        const result = await inspect(target, true)
        if (result) accept(result)
      } catch {
        if (!disposed) setFailed(true)
      } finally {
        if (!disposed) setBusy(false)
      }
    }
    void start()
    return () => {
      disposed = true
      alive.current = false
      stop?.()
    }
  }, [name, instanceId, executablePath, attempt])
  async function action(target: Parameters<typeof diagnosticAction>[1]) {
    setBusy(true)
    setConfirm(false)
    try {
      const result = await diagnosticAction(game, target)
      if (result === true || target === 'reset')
        notify(t(target === 'reset' ? 'diag.cleared' : 'diag.saved'))
    } catch {
      notify(t('error.actionFailed'), { dismissible: true })
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  const waiting = busy || (report?.state === 'running' && !failed)
  return (
    <div className="diagnostic-list">
      <div className="diagnostic-actions">
        <Btn variant="primary" disabled={waiting} onClick={() => setAttempt((n) => n + 1)}>
          {t(waiting ? 'diag.working' : 'diag.retry')}
        </Btn>
        <Btn disabled={waiting || !report || failed} onClick={() => void action('export')}>
          {t('diag.export')}
        </Btn>
        <Btn disabled={waiting} onClick={() => setConfirm(true)}>
          {t('diag.reset')}
        </Btn>
      </div>
      {failed ? (
        <p role="alert">{t('error.actionFailed')}</p>
      ) : !report || report.state === 'running' ? (
        <SkeletonGroup shapes={5} aria-busy="true" />
      ) : (
        report.checks.map((check) => (
          <div className="diagnostic-row" key={check.kind} data-result={check.state}>
            <strong>{t(`diag.${check.kind}`)}</strong>
            <span>{t(`diag.${check.reason}`, { value: check.value ?? 0 })}</span>
            {(check.kind === 'game' || check.kind === 'config') && check.reason === 'ok' && (
              <Btn
                size="sm"
                disabled={busy}
                onClick={() => void action(check.kind === 'game' ? 'game' : 'config')}
              >
                {t('diag.open')}
              </Btn>
            )}
          </div>
        ))
      )}
      <p className="note">{t('diag.hint')}</p>
      <ModalDialog
        open={confirm}
        title={t('diag.reset')}
        onClose={() => setConfirm(false)}
        footer={
          <>
            <Btn data-dialog-cancel onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </Btn>
            <Btn variant="primary" onClick={() => void action('reset')}>
              {t('diag.reset')}
            </Btn>
          </>
        }
      >
        <p>{t('diag.resetHint')}</p>
      </ModalDialog>
    </div>
  )
}
