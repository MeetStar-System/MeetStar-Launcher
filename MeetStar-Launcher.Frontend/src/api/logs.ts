/**
 * 日志读取 API 与日志行解析。
 *
 * `log_read` 的返回形状与 src-tauri/src/commands/logs.rs 的 LogContent 一致；
 * `log_list` 返回可读文件名清单（当前 `host.log` 在前，其后是轮转产物、新的在前）。
 * 浏览器预览下清单退化为 `['host.log']`，读取返回空内容，面板可照常挂载。
 */

import { hasHost, invokeCommand } from './ipc'

/** `log_read` 的返回形状。 */
export interface LogContent {
  /** 日志文件名，如 host.log */
  name: string
  /** 文件全文；大文件被尾部截断时只保留尾部 */
  content: string
  /** 内容因体积上限被截断 */
  truncated: boolean
}

/** 没有宿主时清单只有当前文件；真实清单由 `log_list` 给出。 */
const FALLBACK_FILES = ['host.log']

/** 日志行级别；格式不符时返回 UNKNOWN。 */
export type ParsedLogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'UNKNOWN'

/**
 * 列出可读的日志文件：`host.log` 在前，其后是轮转产物（新的在前）。
 *
 * 宿主缺席或命令失败时退回 `['host.log']`：查看器至少要能打开当前文件，
 * 不能因为列目录失败就整块空白。
 */
export async function listLogFiles(): Promise<string[]> {
  if (!hasHost()) return [...FALLBACK_FILES]
  try {
    const files = await invokeCommand<string[]>('log_list')
    return files.length > 0 ? files : [...FALLBACK_FILES]
  } catch {
    return [...FALLBACK_FILES]
  }
}

/** 读取一份日志内容；越界文件名由宿主返回 LOG_READ_DENIED。 */
export async function readLog(name: string): Promise<LogContent> {
  return invokeCommand<LogContent>('log_read', { name })
}

/**
 * 解析一行落盘日志的级别。
 *
 * 宿主格式：`2026-12-06 17:00:00.123 [INFO] [tag] message`，
 * 取时间戳之后第一个方括号内的级别名。级别名不在四种之内或缺少
 * 方括号、时间戳时返回 UNKNOWN。
 */
export function logLevelOf(line: string): ParsedLogLevel {
  const match = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)? \[([^\]]+)\]/.exec(line)
  if (!match) return 'UNKNOWN'
  const level = match[1]
  return level === 'DEBUG' || level === 'INFO' || level === 'WARN' || level === 'ERROR'
    ? level
    : 'UNKNOWN'
}

/** 文件操作使用宿主清单中的标识，文件名只用于显示。 */
export interface LogInventory {
  today: string
  failed: boolean
  files: {
    id: string
    name: string
    day: string
    kind: 'current' | 'part' | 'archive'
    size: number
  }[]
}
/** 清单失败时由管理页提示重试。 */
export function logInventory(): Promise<LogInventory> {
  return invokeCommand<LogInventory>('log_inventory')
}
/** 只删除已确认的历史归档，失败后刷新清单。 */
export function deleteLogs(ids: string[]): Promise<void> {
  return invokeCommand<void>('log_delete', { ids })
}
/** 用户取消保存时返回 false。 */
export function exportLog(id: string): Promise<boolean> {
  return invokeCommand<boolean>('log_export', { id })
}
/** 打开系统文件管理器，失败时提示用户。 */
export function openLogs(): Promise<void> {
  return invokeCommand<void>('log_open_folder')
}
