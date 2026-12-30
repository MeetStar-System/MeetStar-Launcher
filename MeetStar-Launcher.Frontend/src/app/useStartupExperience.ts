import { useEffect, useState } from 'react'
import { notifyStartupReady } from '../api/bridge'
import { isMainWindowVisible, onStartupMainShown } from '../api/windowApi'

/** 确认冷启动的主窗口已显示。恢复焦点时沿用已完成的交接状态。 */
export function useStartupExperience(ready: boolean, desktop: boolean): boolean {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!ready) return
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

    async function checkVisibility() {
      if (!active || shown) return
      try {
        if (await isMainWindowVisible()) onShown()
      } catch (error) {
        console.warn('读取启动窗口可见性失败', error)
        // 自定义 WebView 权限可能禁用查询，首屏仍需恢复可操作状态。
        onShown()
        return
      }
      if (active && !shown) timer = window.setTimeout(() => void checkVisibility(), 250)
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
      // 优先接收原生交接通知，查询仅用于补足漏掉的事件。
      if (active && !shown) timer = window.setTimeout(() => void checkVisibility(), 250)
    })()

    return () => {
      active = false
      window.clearTimeout(timer)
      unlisten?.()
    }
  }, [ready, desktop])

  return visible
}
