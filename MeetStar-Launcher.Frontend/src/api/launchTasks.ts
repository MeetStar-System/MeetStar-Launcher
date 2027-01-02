import { listen } from '@tauri-apps/api/event'
import { invokeCommand } from './ipc'
import { BUS_TOPICS, wireName, type BusEvent, type UnlistenFn } from './bus'
import type { ResumeSave } from './gameSaves'
import type { MemoryReport } from '../memory'

/** 只接收分类和退出码，不传递进程参数或日志。 */
export interface LaunchTask {
  id: number
  name: string
  startedAt: number
  updatedAt: number
  stage:
    | 'queued'
    | 'checking'
    | 'awaitingConfirmation'
    | 'optimizing'
    | 'applyingMods'
    | 'starting'
    | 'running'
    | 'completed'
    | 'cancelled'
    | 'failed'
  warning: {
    revision: number
    unchecked: boolean
    incompatible?: number
    unavailable: number
  } | null
  memory: MemoryReport | null
  exitCode: number | null
  errorCode: string | null
  diagnosis: 'memory' | 'dependency' | 'monitor' | 'unknown' | null
}
/** 版本号仅在本次会话内比较。 */
export interface Snapshot {
  revision: number
  tasks: LaunchTask[]
}
/** 只接受宿主发布的任务。 */
export function subscribeTasks(accept: (value: Snapshot) => void): Promise<UnlistenFn> {
  const topic = BUS_TOPICS.LAUNCH_TASKS_CHANGED
  return listen<BusEvent<Snapshot>>(wireName(topic), ({ payload }) => {
    if (payload.source === 'host' && payload.topic === topic) accept(payload.payload)
  })
}
/** 恢复窗口时补读任务。 */
export function readTasks(): Promise<Snapshot> {
  return invokeCommand('launch_tasks')
}
/** 创建进程后返回，取消返回 false。 */
export function startTask(
  name: string,
  developerMode: boolean,
  modpack?: string,
  save?: ResumeSave,
  instanceId?: string,
): Promise<boolean> {
  return invokeCommand('launch_task_start', {
    instanceId,
    name,
    developerMode,
    modpack,
    resume: save && { name: save.name, revision: save.revision },
  })
}
/** 决定仅对当前确认版本生效。 */
export function decideTask(id: number, revision: number, proceed: boolean): Promise<boolean> {
  return invokeCommand('launch_task_decide', { id, revision, proceed })
}
/** 写入后拒绝撤销。 */
export function cancelTask(id: number): Promise<boolean> {
  return invokeCommand('launch_task_cancel', { id })
}
