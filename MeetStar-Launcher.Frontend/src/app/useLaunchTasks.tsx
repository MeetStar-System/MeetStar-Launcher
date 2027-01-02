import { useEffect, useState, useRef, useCallback } from 'react'
import { subscribeTasks, readTasks, decideTask, type Snapshot } from '../api/launchTasks'
import { useLocale } from '../i18n/react'
import { notify } from '../components/ui/toast'
import ModalDialog from '../components/ui/ModalDialog'
import Btn from '../components/ui/Btn'
import { memoryMessage } from '../memory'

/** 页面切换保留任务。先监听再读快照，恢复可见时补读。 */
export function useLaunchTasks(enabled: boolean) {
  const { t } = useLocale()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const previous = useRef<Snapshot | null>(null)
  const accept = useCallback(
    (next: Snapshot) => setSnapshot((old) => (old && old.revision >= next.revision ? old : next)),
    [],
  )
  async function refresh() {
    if (enabled) accept(await readTasks())
  }
  useEffect(() => {
    if (!enabled) return
    let disposed = false,
      pending = false
    let retry: number | undefined, off: (() => void) | undefined
    async function sync() {
      if (disposed || pending) return
      pending = true
      window.clearTimeout(retry)
      try {
        if (!off) {
          const stop = await subscribeTasks((next) => {
            if (!disposed) accept(next)
          })
          if (disposed) return stop()
          off = stop
        }
        const next = await readTasks()
        if (!disposed) {
          accept(next)
          setFailed(false)
        }
      } catch (error) {
        if (!disposed) {
          console.warn('同步启动任务失败', error)
          setFailed(true)
          retry = window.setTimeout(sync, 3000)
        }
      } finally {
        pending = false
      }
    }
    function visible() {
      if (!document.hidden) void sync()
    }
    void sync()
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      off?.()
      window.clearTimeout(retry)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [enabled, accept])
  useEffect(() => {
    const last = previous.current
    previous.current = snapshot
    if (!last || !snapshot || last === snapshot) return
    for (const task of snapshot.tasks) {
      const old = last.tasks.find((item) => item.id === task.id)
      if (task.memory && !old?.memory)
        notify(memoryMessage(t, task.memory), {
          dismissible: true,
          tone: task.memory.status === 'failed' ? 'error' : 'info',
        })
      if (task.diagnosis && !old?.diagnosis)
        notify(t('launchTask.exited', { name: task.name }), { tone: 'error', dismissible: true })
    }
  }, [snapshot, t])
  const tasks = snapshot?.tasks ?? []
  const prompt = tasks.find((task) => task.stage === 'awaitingConfirmation')
  const warning = prompt?.warning
  async function decide(proceed: boolean) {
    if (!prompt || !warning || busy) return
    setBusy(true)
    try {
      if (!(await decideTask(prompt.id, warning.revision, proceed))) await refresh()
    } catch {
      notify(t('error.actionFailed'), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  const dialog = (
    <ModalDialog
      open={!!warning}
      title={t('launchHealth.title')}
      onClose={() => void decide(false)}
      footer={
        <>
          <Btn data-dialog-cancel disabled={busy} onClick={() => void decide(false)}>
            {t('common.cancel')}
          </Btn>
          <Btn variant="primary" disabled={busy} onClick={() => void decide(true)}>
            {t('launchHealth.proceed')}
          </Btn>
        </>
      }
    >
      {prompt && warning && (
        <>
          <p>
            {!!warning.incompatible && (
              <span>
                {t('launchHealth.incompatible', { name: prompt.name, count: warning.incompatible })}
                <br />
              </span>
            )}
            {(warning.unchecked || !!warning.unavailable) &&
              t(warning.unchecked ? 'launchHealth.unchecked' : 'launchHealth.missing', {
                name: prompt.name,
                count: warning.unavailable,
              })}
          </p>
          <p className="note">{t('launchHealth.hint')}</p>
        </>
      )}
    </ModalDialog>
  )
  return { tasks, dialog, refresh, failed, ready: !!snapshot }
}
