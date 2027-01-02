import { listen } from '@tauri-apps/api/event'
import { BUS_TOPICS, wireName, type BusEvent, type UnlistenFn } from './bus'
import { hasHost, invokeCommand } from './ipc'

/** 同一宿主的查询与事件共用版本号，提醒编号仅在新一轮离线时更新。 */
export interface RuntimeSnapshot {
  revision: number
  steam: 'unknown' | 'running' | 'stopped'
  externalGames?: string[]
  runningApps: string[]
  notice: { id: number; kind: 'offline'; tone: 'warning' } | null
}

/** 首次调用启动宿主监测，失败时保留当前页面状态。 */
export function runtimeSnapshot(): Promise<RuntimeSnapshot> {
  return invokeCommand('runtime_snapshot')
}

/** 只接受宿主发布的运行状态，插件同名事件不参与版本比较。 */
export async function onRuntimeChanged(
  handler: (snapshot: RuntimeSnapshot) => void,
): Promise<UnlistenFn> {
  if (!hasHost()) return () => {}
  return listen<BusEvent<RuntimeSnapshot>>(wireName(BUS_TOPICS.RUNTIME_CHANGED), ({ payload }) => {
    if (payload.source === 'host' && payload.topic === BUS_TOPICS.RUNTIME_CHANGED)
      handler(payload.payload)
  })
}
