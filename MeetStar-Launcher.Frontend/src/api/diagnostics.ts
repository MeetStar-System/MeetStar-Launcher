import { invokeCommand } from './ipc'
import { listen } from '@tauri-apps/api/event'
import { wireName, BUS_TOPICS, type BusEvent, type UnlistenFn } from './bus'
import type { LauncherApp } from '../types'

/** 宿主检查结果只包含白名单字段。 */
export interface Report {
  name: string
  instanceId: string
  revision: number
  state: 'running' | 'done'
  checks: {
    kind: 'game' | 'config' | 'mods' | 'steam' | 'workshop' | 'disk' | 'memory'
    state: 'ok' | 'warning' | 'error' | 'info'
    reason:
      | 'denied'
      | 'invalid'
      | 'missing'
      | 'busy'
      | 'full'
      | 'unknown'
      | 'ok'
      | 'offline'
      | 'optional'
      | 'unavailable'
      | 'mib'
    value: number | null
  }[]
}
/** 订阅检查状态，忽略插件事件。 */
export function onReport(accept: (value: Report) => void): Promise<UnlistenFn> {
  const topic = BUS_TOPICS.DIAGNOSTICS_CHANGED
  return listen<BusEvent<Report>>(wireName(topic), ({ payload }) => {
    if (payload.topic === topic && payload.source === 'host') accept(payload.payload)
  })
}
/** 只通过实例标识解析目标，不传文件系统目标路径。 */
export function inspect(game: LauncherApp, run: boolean): Promise<Report | null> {
  return invokeCommand(run ? 'diagnostics_run' : 'diagnostics_snapshot', {
    name: game.name,
    instanceId: game.instanceId,
  })
}
/** 导出取消返回 false，失败由界面提示。 */
export function diagnosticAction(
  game: LauncherApp,
  target: 'game' | 'config' | 'export' | 'reset',
): Promise<boolean | void> {
  const action = target === 'export' || target === 'reset' ? target : 'open'
  return invokeCommand('diagnostics_' + action, {
    name: game.name,
    instanceId: game.instanceId,
    target,
  })
}
/** 由宿主验证分组和可执行文件，失败保留编辑草稿。 */
export function saveInstance(instance: LauncherApp): Promise<LauncherApp> {
  return invokeCommand('save_instance', { instance })
}
/** 选择实例并持久化，返回名称。 */
export function selectInstance(instanceId: string): Promise<string> {
  return invokeCommand('select_instance', { instanceId })
}
/** 只移除实例登记。 */
export function removeInstance(instanceId: string): Promise<boolean> {
  return invokeCommand('remove_instance', { instanceId })
}
