/**
 * 领域事件总线的前端订阅层。
 *
 * 宿主经 Tauri `emit` 推送的事件，其 payload 是 `Event` 结构
 * `{ topic, source, payload }`：真实业务数据在内层 `payload`。
 * 本模块统一完成解包、宿主缺席降级与按主题订阅，订阅方只接触业务数据。
 * 浏览器预览下没有 Tauri 事件总线，返回空取消函数，界面可照常渲染。
 */

import { listen } from '@tauri-apps/api/event'
import type { AppearanceSettings, GameItem, LaunchRecord } from '../types'
import { hasHost } from './ipc'

/** 宿主推送的事件外层结构；payload 是各主题自己的业务数据。 */
export interface BusEvent<TPayload> {
  /** 主题名，如 "apps.changed" */
  topic: string
  /** 事件来源；宿主为 "host"，插件发布的事件为 "plugin" */
  source: string
  /** 业务数据载荷 */
  payload: TPayload
}

/** 取消订阅函数：调用后该订阅不再回调。 */
export type UnlistenFn = () => void

/** 常见的日志级别字面量，与宿主 logging/ 模块的 as_str() 一致。 */
export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR'

/** `log.written` 的业务载荷。 */
export interface LogWrittenPayload {
  level: LogLevel
  tag: string
  message: string
}

/** `apps.changed` 的业务载荷。 */
export type AppsChangedPayload = GameItem[]

/** `appearance.changed` 的业务载荷。 */
export type AppearanceChangedPayload = AppearanceSettings

/** 浏览器预览或宿主缺席时返回的空取消函数。 */
const noopUnlisten: UnlistenFn = () => {}

/** 插件事件的业务载荷；`code` 取宿主稳定错误码前缀。 */
export interface PluginEventPayload {
  id: string
  version?: string
  code?: string
  detail?: string
}

/** 事件名常量：与 src-tauri/src/bus/event.rs 的 Topic 一一对应。 */
export const BUS_TOPICS = {
  MODTASKS_CHANGED: 'modtasks.changed',
  MODS_FILES: 'mods.files',
  COLLECTIONS_PROGRESS: 'collections.progress',
  WORKSHOP_CHANGED: 'mods.workshop.changed',
  DIAGNOSTICS_CHANGED: 'diagnostics.changed',
  LAUNCH_TASKS_CHANGED: 'launch.tasks.changed',
  RUNTIME_CHANGED: 'runtime.changed',
  SESSIONS_CHANGED: 'sessions.changed',
  APPS_CHANGED: 'apps.changed',
  APPEARANCE_CHANGED: 'appearance.changed',
  MODPACKS_CHANGED: 'modpacks.changed',
  LOG_WRITTEN: 'log.written',
  PLUGIN_INSTALLED: 'plugin.installed',
  PLUGIN_UNINSTALLED: 'plugin.uninstalled',
  PLUGIN_FAILED: 'plugin.failed',
  /**
   * 宿主收到「打开插件包」请求（双击关联文件、第二个实例转交 argv）。
   *
   * 这里写 `plugin.open-requested` 而非驼峰：宿主直发的事件名固定为
   * `plugin-open-requested`（`src-tauri/src/second_instance.rs` 的
   * `EVENT_OPEN_REQUESTED`，受 Tauri 的字符集限制只能用连字符），
   * 而 Tauri 的事件名按大小写精确匹配。`wireName` 把点换成连字符后必须一字不差。
   */
  PLUGIN_OPEN_REQUESTED: 'plugin.open-requested',
} as const

/**
 * 契约主题 → Tauri 事件名的编码规则：点换连字符。
 *
 * Tauri 的 `emit` 只接受字母数字与 `-` `/` `:` `_`，带点的主题会被宿主拒绝
 * （宿主 `bus/bridge.rs` 的 `wire_name` 做同样替换）。主题字符串本身仍是
 * `apps.changed` 这种契约名，前端订阅与插件订阅都按它，编码只在传输层。
 */
export function wireName(topic: string): string {
  return topic.replace(/\./g, '-')
}

/** 把 `Event` 外层解包成业务数据；载荷缺失时回落为 null。 */
function unwrap<TPayload>(event: { payload: unknown }): TPayload | null {
  const outer = event.payload
  if (outer && typeof outer === 'object' && 'payload' in (outer as Record<string, unknown>)) {
    return (outer as BusEvent<TPayload>).payload ?? null
  }
  return (outer ?? null) as TPayload | null
}

/**
 * 订阅一个主题，返回取消订阅函数。
 *
 * handler 收到的是解包后的业务数据；载荷缺失的事件直接丢弃。
 * 宿主缺席时返回空取消函数，避免调用栈进入 Tauri 后因缺
 * `__TAURI_INTERNALS__` 抛错。
 */
export async function onBusEvent<T>(
  topic: string,
  handler: (payload: T) => void,
  hostOnly = false,
): Promise<UnlistenFn> {
  if (!hasHost()) return noopUnlisten
  return listen<BusEvent<T>>(wireName(topic), (event) => {
    if (hostOnly && event.payload?.source !== 'host') return
    const payload = unwrap<T>(event)
    if (payload !== null) handler(payload)
  })
}

/** 订阅游戏库整表变更；payload 为 GameItem[]。 */
export function onAppsChanged(handler: (payload: AppsChangedPayload) => void): Promise<UnlistenFn> {
  return onBusEvent<AppsChangedPayload>(BUS_TOPICS.APPS_CHANGED, handler)
}

/** 订阅外观设置整份变更；payload 为 AppearanceSettings。 */
export function onAppearanceChanged(
  handler: (payload: AppearanceChangedPayload) => void,
): Promise<UnlistenFn> {
  return onBusEvent<AppearanceChangedPayload>(BUS_TOPICS.APPEARANCE_CHANGED, handler)
}

/** 订阅新日志行；payload 为 { level, tag, message }。 */
export function onLogWritten(handler: (payload: LogWrittenPayload) => void): Promise<UnlistenFn> {
  return onBusEvent<LogWrittenPayload>(BUS_TOPICS.LOG_WRITTEN, handler)
}

/** 订阅安装、卸载、失败三类插件事件；回调收到业务载荷。 */
export function onPluginEvent(
  topic: (typeof BUS_TOPICS)['PLUGIN_INSTALLED' | 'PLUGIN_UNINSTALLED' | 'PLUGIN_FAILED'],
  handler: (payload: PluginEventPayload) => void,
): Promise<UnlistenFn> {
  return onBusEvent<PluginEventPayload>(topic, handler)
}

/** `plugin.openRequested` 的业务载荷：待安装的插件包绝对路径（本轮新增的）。 */
export interface PluginOpenRequestedPayload {
  paths: string[]
}

/**
 * 订阅「打开插件包」请求。
 *
 * 该事件的载荷是 `{ paths }` 本身，不经 `Event { topic, source, payload }`
 * 包装（宿主用 `AppHandle::emit` 直发），所以走 `onBusEvent` 的解包会原样返回。
 * 收到后仍要调 `plugin_take_pending_path` 取全量队列：事件在窗口未就绪时会丢，
 * 队列不会。
 */
export function onPluginOpenRequested(
  handler: (payload: PluginOpenRequestedPayload) => void,
): Promise<UnlistenFn> {
  return onBusEvent<PluginOpenRequestedPayload>(BUS_TOPICS.PLUGIN_OPEN_REQUESTED, handler)
}

/** 启动记录列表的形状，供外观订阅方按 launches 字段刷新时引用。 */
export type { LaunchRecord }
