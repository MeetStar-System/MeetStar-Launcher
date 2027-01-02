import { hasHost, invokeCommand } from './api/ipc'
import { notify } from './components/ui/toast'
import type { useLocale } from './i18n/react'

/** 宿主采样结果。 */
export interface MemoryReport {
  status: 'completed' | 'denied' | 'failed' | 'busy' | 'unsupported'
  completedSteps: number
  beforeBytes: number | null
  afterBytes: number | null
  elapsedMs: number
}

/** 拒绝授权和系统错误只提示结果，保留用户已确认的启动。 */
export async function runMemory(
  t: ReturnType<typeof useLocale>['t'],
  game?: string,
): Promise<void> {
  if (!navigator.userAgent.includes('Windows')) return
  try {
    if (!hasHost()) {
      if (!game) notify(t('memory.unsupported'), { tone: 'info' })
      return
    }
    const result = await invokeCommand<MemoryReport | null>('optimize_memory', { game })
    if (!result) return
    notify(memoryMessage(t, result), {
      tone: result.status === 'failed' ? 'error' : 'info',
      dismissible: true,
    })
  } catch {
    notify(t('error.actionFailed'), { tone: 'error', dismissible: true })
  }
}

/** 任务详情和手动操作共用实测值。 */
export function memoryMessage(t: ReturnType<typeof useLocale>['t'], result: MemoryReport): string {
  const { status, completedSteps, beforeBytes, afterBytes, elapsedMs } = result
  const message = t(`memory.${status}`, { count: completedSteps })
  const mib = 1048576
  const delta =
    beforeBytes === null || afterBytes === null
      ? null
      : Math.round((afterBytes - beforeBytes) / mib)
  const details =
    delta === null || beforeBytes === null || afterBytes === null
      ? ''
      : t('memory.measure', {
          before: Math.round(beforeBytes / mib),
          after: Math.round(afterBytes / mib),
          delta: (delta > 0 ? '+' : '') + delta,
          ms: elapsedMs,
        })
  return message + (details ? ' ' + details : '')
}
