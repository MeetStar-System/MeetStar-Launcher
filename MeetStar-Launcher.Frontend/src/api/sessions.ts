import { hasHost, invokeCommand } from './ipc'
import { BUS_TOPICS, onBusEvent } from './bus'

/** 会话时间和时长均以毫秒计，缺少结束时间且未运行表示记录中断。 */
export interface GameSession {
  name: string
  startedAt: number
  endedAt: number | null
  durationMs: number
  running: boolean
  exitCode: number | null
  sync: 'pending' | 'synced' | 'partial' | 'unsupported' | 'unavailable'
  achievements: { id: string; title: string; unlockedAt: number }[]
}

/** 损坏时抛错，保留重试入口。 */
export async function gameSessions(name: string): Promise<GameSession[]> {
  return hasHost() ? invokeCommand('game_sessions', { name }) : []
}

/** 按需执行单次检测。持续监测由运行状态服务负责。 */
export async function steamRunning(): Promise<boolean> {
  return hasHost() ? invokeCommand('steam_running') : true
}

/** 收到会话变化后按游戏重新读取权威记录。 */
export function onSessionsChanged(
  handler: (event: { name: string; startedAt: number; finished: boolean }) => void,
): Promise<() => void> {
  return onBusEvent(BUS_TOPICS.SESSIONS_CHANGED, handler)
}
