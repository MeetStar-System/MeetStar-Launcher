import { useEffect, useState } from 'react'
import { hasHost } from '../api/ipc'
import { beginStartup, onStartupStage, readStartupStage, type StartupStage } from '../api/windowApi'

const stages = ['starting', 'library', 'plugins', 'interface'] as const
type Stage = (typeof stages)[number]

/** 收到服务就绪通知后才挂载应用。订阅与快照可能交错，迟到的旧阶段不回退进度。 */
export function useStartupStage(enabled = true): Stage {
  const [stage, setStage] = useState<Stage>(() => (hasHost() ? 'starting' : 'interface'))
  useEffect(() => {
    if (!enabled || !hasHost()) return
    let active = true
    let complete = false
    let off: (() => void) | undefined
    let timer: number | undefined
    function receive(value: StartupStage) {
      if (!active || complete || value === 'failed') return
      const next = value === 'ready' || value === 'waiting' ? 'interface' : value
      setStage((previous) => (stages.indexOf(next) > stages.indexOf(previous) ? next : previous))
      if (next === 'interface') {
        complete = true
        window.clearTimeout(timer)
        off?.()
        off = undefined
      }
    }
    async function check(begin: boolean) {
      if (!active || complete) return
      try {
        const current = await (begin ? beginStartup() : readStartupStage())
        receive(current)
        begin = current === 'starting'
      } catch (error) {
        console.warn('同步启动进度失败', error)
      }
      if (active && !complete) timer = window.setTimeout(() => void check(begin), 250)
    }
    void (async () => {
      try {
        const unlisten = await onStartupStage(receive)
        if (!active || complete) {
          unlisten()
          return
        }
        off = unlisten
      } catch (error) {
        console.warn('订阅启动进度失败，改用阶段查询', error)
      }
      await check(true)
    })()
    return () => {
      active = false
      off?.()
      window.clearTimeout(timer)
    }
  }, [enabled])
  return stage
}
