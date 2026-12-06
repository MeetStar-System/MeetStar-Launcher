/**
 * 下载器 IPC 封装（downloader_invoke）。
 *
 * 命令统一走 downloader_invoke(method, payload)，业务语义由子模块
 * MeetStar-Launcher.Downloader 解释，主仓只按冻结契约转发。浏览器预览（无 Tauri 宿主）
 * 时事件订阅返回空取消函数，界面可照常渲染。
 */

import { listen } from '@tauri-apps/api/event'
import { wireName } from './bus'
import { invokeCommand, hasHost } from './ipc'

/** 向下载器子模块转发一条方法调用；payload 为该方法冻结的入参形状。 */
async function downloaderInvoke<T>(method: string, payload: unknown): Promise<T> {
  return invokeCommand<T>('downloader_invoke', { method, payload })
}

export type DownloadState =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface TaskSnapshot {
  taskId: string
  url: string
  targetPath: string
  state: DownloadState
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  percent: number
  code: string | null
  message: string | null
}

export interface DownloadConfig {
  taskConcurrency: number
  segmentsPerTask: number
  globalConnections: number
  segmentBytes: number
  progressIntervalMs: number
  maxRetries: number
  retryBaseMs: number
  connectTimeoutSecs: number
}

/** 配置增量：未给出的字段由子模块沿用原值。 */
export type ConfigPatch = Partial<DownloadConfig>

export interface EnqueueParams {
  url: string
  targetPath: string
  taskId?: string
  sha256?: string
  overwrite?: boolean
}

export interface EnqueueResult {
  taskId: string
}

export interface TaskIdParams {
  taskId: string
}

/** 入队一个下载任务，返回子模块分配或调用方指定的 taskId。 */
export function enqueue(params: EnqueueParams): Promise<EnqueueResult> {
  return downloaderInvoke<EnqueueResult>('enqueue', params)
}

/** 暂停指定任务；任务不存在由子模块返回 DOWNLOADER_TASK_NOT_FOUND。 */
export function pause(params: TaskIdParams): Promise<void> {
  return downloaderInvoke<void>('pause', params)
}

export function resume(params: TaskIdParams): Promise<void> {
  return downloaderInvoke<void>('resume', params)
}

export function cancel(params: TaskIdParams): Promise<void> {
  return downloaderInvoke<void>('cancel', params)
}

/** 查询单个任务快照。 */
export function status(params: TaskIdParams): Promise<TaskSnapshot> {
  return downloaderInvoke<TaskSnapshot>('status', params)
}

/** 列出全部任务快照。 */
export function list(): Promise<TaskSnapshot[]> {
  return downloaderInvoke<TaskSnapshot[]>('list', {})
}

export function remove(params: TaskIdParams): Promise<void> {
  return downloaderInvoke<void>('remove', params)
}

/** 应用配置增量并返回变更后的完整配置。 */
export function configure(patch: ConfigPatch): Promise<DownloadConfig> {
  return downloaderInvoke<DownloadConfig>('configure', patch)
}

/** 下载进度事件名。 */
export const DOWNLOADER_EVENT_PROGRESS = 'downloader.progress'
/** 任务状态变化事件名。 */
export const DOWNLOADER_EVENT_STATE = 'downloader.state'
/** 任务完成事件名。 */
export const DOWNLOADER_EVENT_COMPLETED = 'downloader.completed'
/** 任务失败事件名。 */
export const DOWNLOADER_EVENT_FAILED = 'downloader.failed'

export interface DownloaderProgressEvent {
  taskId: string
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  percent: number
  state: DownloadState
}

export interface DownloaderStateEvent {
  taskId: string
  state: DownloadState
  reason: string | null
}

export interface DownloaderCompletedEvent {
  taskId: string
  targetPath: string
  totalBytes: number
  sha256: string | null
}

export interface DownloaderFailedEvent {
  taskId: string
  code: string
  message: string
}

/**
 * 订阅下载器事件，返回取消订阅函数。
 *
 * 浏览器预览下没有 Tauri 事件总线，hasHost() 为 false 时直接返回空取消函数，
 * 避免调用栈进入 listen 后因缺 __TAURI_INTERNALS__ 抛错。
 *
 * 事件名要过 [`wireName`]：下载器子模块按 `downloader.progress` 这种点分名发出，
 * 而 Tauri 的 `emit` 拒绝带点的名字，宿主侧同样做了编码，这里必须解回来。
 */
export async function onDownloaderEvent<E>(
  event: string,
  handler: (payload: E) => void,
): Promise<() => void> {
  if (!hasHost()) return () => {}
  return listen<E>(wireName(event), (e) => handler(e.payload))
}
