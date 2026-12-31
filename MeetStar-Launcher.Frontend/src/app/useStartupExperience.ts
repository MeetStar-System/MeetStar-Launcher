import { useEffect, useState } from 'react'
import { notifyStartupReady } from '../api/bridge'
import { readStartupStage, onStartupMainShown } from '../api/windowApi'

/** 确认首屏和启动页打字动画均已完成。恢复焦点时沿用已完成的交接状态。 */
export function useStartupExperience(ready: boolean, desktop: boolean, typed = true): boolean {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!ready || !typed) return
    let active = true
    let shown = false
    let unlisten: (() => void) | undefined
    let timer: number | undefined

    function onShown() {
      if (!active || shown) return
      shown = true
      window.clearTimeout(timer)
      setVisible(true)
    }

    if (!desktop) {
      const frame = requestAnimationFrame(onShown)
      return () => cancelAnimationFrame(frame)
    }

    async function checkStage() {
      if (!active || shown) return
      try {
        if ((await readStartupStage()) === 'ready') onShown()
      } catch (error) {
        console.warn('读取启动阶段失败', error)
        // 窗口在加载页阶段已可见，查询失败时仍需等待就绪事件或下一次补读。
      }
      if (active && !shown) timer = window.setTimeout(() => void checkStage(), 250)
    }

    void (async () => {
      try {
        const off = await onStartupMainShown(onShown)
        if (!active) {
          off()
          return
        }
        unlisten = off
      } catch (error) {
        console.warn('订阅主窗口交接事件失败', error)
      }
      if (!active) return
      try {
        await notifyStartupReady()
      } catch (error) {
        console.warn('通知宿主首屏就绪失败', error)
      }
      // 优先接收首屏交接通知，查询仅用于补足漏掉的事件。
      if (active && !shown) timer = window.setTimeout(() => void checkStage(), 250)
    })()

    return () => {
      active = false
      window.clearTimeout(timer)
      unlisten?.()
    }
  }, [ready, desktop, typed])

  return visible
}
