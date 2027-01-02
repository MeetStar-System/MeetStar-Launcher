import { useEffect, useRef, useState } from 'react'
import { onRuntimeChanged, runtimeSnapshot, type RuntimeSnapshot } from '../api/runtime'
import { dismiss, notify } from '../components/ui/toast'
import { useLocale } from '../i18n/react'

/** 先订阅再补读。启动提示期间或窗口隐藏时仅保存最新状态，恢复后再展示有效提醒。 */
export function useRuntimeStatus(enabled: boolean, blocked: boolean) {
  const { t } = useLocale()
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null)
  const [visible, setVisible] = useState(!document.hidden)
  const shown = useRef<{ id: number; toast: number } | null>(null)

  useEffect(() => {
    if (!enabled) return
    let disposed = false
    let off: (() => void) | undefined
    function accept(next: RuntimeSnapshot) {
      if (!disposed) setSnapshot((old) => (old && old.revision >= next.revision ? old : next))
    }
    let retry: number | undefined
    let delay = 1000
    let connecting = false
    async function sync() {
      if (connecting || disposed) return
      connecting = true
      window.clearTimeout(retry)
      try {
        if (!off) {
          const unlisten = await onRuntimeChanged(accept)
          if (disposed) return unlisten()
          off = unlisten
        }
        accept(await runtimeSnapshot())
        if (!disposed) setVisible(!document.hidden)
        delay = 1000
      } catch (error) {
        if (disposed) return
        console.warn('同步运行状态失败', error)
        retry = window.setTimeout(() => void sync(), delay)
        delay = Math.min(delay * 2, 30000)
      } finally {
        connecting = false
      }
    }
    function visibility() {
      setVisible(false)
      if (!document.hidden) void sync()
    }
    void sync()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      disposed = true
      window.clearTimeout(retry)
      off?.()
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [enabled])

  useEffect(() => {
    const notice = snapshot?.notice
    if (shown.current && shown.current.id !== notice?.id) {
      dismiss(shown.current.toast)
      shown.current = null
    }
    if (!enabled || blocked || !visible || document.hidden || !notice || shown.current) return
    shown.current = {
      id: notice.id,
      toast: notify(t(`sessions.${notice.kind}`), { tone: notice.tone, duration: 6500 }),
    }
  }, [enabled, blocked, visible, snapshot, t])

  return { running: snapshot?.runningApps ?? [], external: snapshot?.externalGames ?? [] }
}
