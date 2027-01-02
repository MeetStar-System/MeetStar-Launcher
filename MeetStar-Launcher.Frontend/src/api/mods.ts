import { WorkshopCache } from './workshopCache'
import { Channel } from '@tauri-apps/api/core'
import { hasHost, invokeCommand } from './ipc'
import type {
  InstalledMod,
  LauncherApp,
  ModAnalysis,
  ScanProgress,
  Modpack,
  ModpackRevision,
  ModState,
} from '../types'

/** 宿主开放的模组管理入口与分析能力。 */
export interface ModAdapter {
  executable: string
  gameId: string
  steamAppId: number
  directory: string
  deepAnalysis: boolean
}

/** 注册表读取失败时由调用方隐藏入口并记录错误。 */
export function loadModAdapters(): Promise<ModAdapter[]> {
  return invokeCommand('mods_adapters')
}

/** 按程序名识别入口，未登记时返回 undefined。 */
export function modAdapter(
  app: LauncherApp | null | undefined,
  adapters: ModAdapter[],
): ModAdapter | undefined {
  const stem = app?.executablePath
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.exe$/, '')
  return adapters.find((item) => item.executable === stem)
}

/** 游戏当前配置，文件缺失与明确停用分别由 configured 和 entries 表示。 */
export interface ActiveMods {
  workshopNames?: Record<string, string>
  canSubscribe?: boolean
  canUnsubscribe?: boolean
  revision: string
  configured: boolean
  mods: InstalledMod[]
  warnings: string[]
  subscriptions: string[] | null
  entries: { id: string | null; reference: string; name: string | null; available: boolean }[]
  packs: { name: string; coverIds: string[]; count: number; locked: boolean; matches: boolean }[]
}

/** 配置引用未变化时返回 null，读取失败由页面显示并继续重试。 */
export function readActiveMods(game: string, known?: string): Promise<ActiveMods | null> {
  return invokeCommand('mods_active', { game, known })
}

/** 只读查询当前 Steam 账号的工坊订阅；失败时保留本机列表。 */
export function steamSubscriptions(game: string): Promise<string[]> {
  return invokeCommand('mods_subscriptions', { game })
}

/** 按完整索引排列更新游戏配置，失败后重读以保留外部修改。 */
export function reorderActiveMods(game: string, known: string[], order: number[]): Promise<void> {
  return invokeCommand('mods_reorder', { game, known, order })
}

/** 增删当前引用，官启并发修改时由页面刷新后重试。 */
export function toggleActiveMod(
  game: string,
  known: string[],
  change: { enableId: string } | { disableIndex: number },
): Promise<void> {
  return invokeCommand('mods_toggle', { game, known, ...change })
}

/** 立即应用已保存整合包，空名称用于经确认的停用全部操作。 */
export function applyMods(game: string, name: string): Promise<void> {
  return invokeCommand('mods_apply', { game, name })
}

/** 重新扫描宿主模组并加载整合包；扫描失败由调用者展示。 */
export function loadMods(game: string): Promise<ModState> {
  return invokeCommand<ModState>('mods_state', { game })
}

/** 读取扫描结果中的本机模组图标；缺图返回 null，调用方负责释放临时地址。 */
export async function loadModIcon(path: string): Promise<string | null> {
  const bytes = await invokeCommand<number[] | null>('image_read', { path })
  if (!bytes?.length) return null
  return URL.createObjectURL(new Blob([Uint8Array.from(bytes)]))
}

/** 登记用户选中的缺失平台项，修订变化时需重新预检。 */
export function trackMissing(
  game: string,
  pack: Modpack,
  revision: string,
  ids: string[],
): Promise<{ added: number; reused: number; skipped: number }> {
  return invokeCommand('modpack_track_missing', { game, pack, revision, ids })
}

/** 当前预检记录，清单预览不提供跟踪修订。 */
export interface ModCheck {
  revision?: string
  subscribed?: boolean | null
  subscriptionError?: string | null
  id: string
  status: 'installed' | 'verified' | 'recoverable' | 'mismatch' | 'damaged' | 'unknown' | 'missing'
  expected: string | null
  actual: string | null
  detail: string | null
  taskId: string | null
}

/** 核对本机引用和快照，修订变化时由调用方提示刷新。 */
export function checkModpack(game: string, pack: Modpack): Promise<ModCheck[]> {
  return invokeCommand('modpack_check', { game, pack })
}

/** 停止对应的扫描；旧请求不会取消新的扫描。 */
export function cancelEventAnalysis(eventRequest: number): Promise<void> {
  return invokeCommand('mods_cancel_analysis', { eventRequest })
}

/** 深入分析附带 事件及国策或任务重复报告，失败由页面显示。 */
export function analyzeMods(
  game: string,
  pack: Modpack,
  id: number,
  deep: boolean,
  force: boolean,
  onProgress: (value: ScanProgress) => void,
): Promise<ModAnalysis> {
  const progress = hasHost() ? new Channel<ScanProgress>() : undefined
  if (progress) progress.onmessage = onProgress
  return invokeCommand('mods_analyze', {
    game,
    pack,
    eventRequest: deep ? id : undefined,
    scanRequest: deep ? undefined : id,
    force,
    progress,
  })
}

/** 获取整合包不可变修订记录。 */
export function modpackHistory(game: string, name: string): Promise<ModpackRevision[]> {
  return invokeCommand('modpack_history', { game, name })
}

/** 保存当前模组的独立内容快照。 */
export function lockModpack(game: string, name: string): Promise<Modpack[]> {
  return invokeCommand('modpack_lock', { game, name })
}

/** 预检目标修订，过期时需刷新历史。 */
export function previewRollback(game: string, name: string, number: number): Promise<PackPreview> {
  return invokeCommand('modpack_rollback_preview', { game, name, number })
}

/** 从历史修订追加恢复记录。 */
export function rollbackModpack(
  game: string,
  name: string,
  number: number,
  token: string,
): Promise<Modpack[]> {
  return invokeCommand('modpack_rollback', { game, name, number, token })
}

/** 创建或更新整合包；保存成功后返回宿主列表。 */
export function saveModpack(
  game: string,
  pack: Modpack,
  originalName?: string,
): Promise<Modpack[]> {
  return invokeCommand<Modpack[]>('modpack_save', { game, pack, originalName })
}

/** 删除整合包记录，宿主保留本地模组。 */
export function deleteModpack(game: string, name: string): Promise<Modpack[]> {
  return invokeCommand<Modpack[]>('modpack_delete', { game, name })
}

/** 安装用户选择的模组目录或 ZIP，取消时返回 null。 */
export function importMod(
  game: string,
  sourceType: 'folder' | 'zip',
  localName?: string,
  paradoxId?: string,
): Promise<string | null> {
  return invokeCommand('mods_import', { game, sourceType, localName, paradoxId })
}

/** 清单预览保留原始包名，提交时只传一次性标识。 */
export interface PackPreview {
  token: string
  current: ModpackRevision
  candidate: Modpack
  locks: ModpackRevision['locks']
  items: ModCheck[]
}

/** 选择外部清单并预检，取消时返回 null。 */
export function previewModpack(game: string, pack: Modpack): Promise<PackPreview | null> {
  return invokeCommand('modpack_preview', { game, pack })
}

/** 确认追加修订，预览失效时由调用者引导重新比较。 */
export function updateModpack(
  game: string,
  token: string,
  unlock: boolean,
  copyName?: string,
): Promise<Modpack> {
  return invokeCommand('modpack_update', { game, token, unlock, copyName })
}

/** 导入社区整合包清单，取消时返回 null。 */
export function importModpack(game: string): Promise<Modpack | PackPreview | null> {
  return invokeCommand('modpack_import', { game, compareExisting: true })
}

/** 导出已保存的整合包，取消时返回 false。 */
export function exportModpack(
  game: string,
  name: string,
  referencesOnly = false,
  expectedRevision?: ModpackRevision,
): Promise<boolean> {
  return invokeCommand('modpack_export', { game, name, referencesOnly, expectedRevision })
}

/** 工坊返回的公开信息，订阅与安装分别由 Steam 和本机扫描判定。 */
export interface WorkshopItem {
  details?: {
    ownerId: string | null
    created: number
    size: number | null
    votesUp: number
    votesDown: number
    subscribers: number | null
    favorites: number | null
    visitors: number | null
    previews: string[]
    children: string[]
  }
  id: string
  title: string
  description: string
  tags: string[]
  preview: string | null
  updated: number
  subscribed: boolean
}

/** 从第一页开始查询，数字关键词直接定位单项。 */
export interface WorkshopSearch {
  query: string
  sort: 'popular' | 'recent' | 'relevant'
  page: number
  tag: string
}

/** 查询游戏工坊；客户端不可用时页面保留官方页面与编号查询。 */
export function searchWorkshop(
  game: string,
  search: WorkshopSearch,
): Promise<{ total: number; items: WorkshopItem[] }> {
  return invokeCommand('mods_workshop_search', { game, ...search })
}

// 缓存二进制而非临时地址，卡片与抽屉可各自释放地址。
const previews = new WorkshopCache<Blob>(32 * 1024 * 1024, (blob) => Math.max(1, blob.size))

/** 读取宿主校验过的预览图，调用方在图片卸载时释放临时地址。 */
export async function loadWorkshopPreview(url: string): Promise<string> {
  const blob = await previews.read(url, async () => {
    const bytes = await invokeCommand<ArrayBuffer>('mods_workshop_preview', { url })
    return new Blob([bytes])
  })
  return URL.createObjectURL(blob)
}

/** 查询属于指定游戏的公开 Steam 条目，失败由调用方展示。 */
export function lookupWorkshop(game: string, id: string): Promise<{ id: string; title: string }> {
  return invokeCommand('mods_workshop_lookup', { game, id })
}

/** 在系统浏览器中打开指定游戏的平台官方页面。 */
export function openModPage(game: string, source: 'steam' | 'paradox', id?: string): Promise<void> {
  return invokeCommand('mods_open_page', { game, source, id })
}

export interface ModTask {
  scanError?: string
  id: string
  game: string
  source: 'direct' | 'steam' | 'paradox'
  itemId: string
  localName: string | null
  installedId: string | null
  error: string | null
  hasArchive: boolean
}

/** 登记平台任务或经现有下载器下载 ZIP。 */
export function addModTask(
  game: string,
  source: ModTask['source'],
  itemId: string,
  localName?: string,
  url?: string,
): Promise<ModTask> {
  return invokeCommand('mods_task_add', { game, source, itemId, localName, url })
}

/** 获取宿主模组任务和已安装状态。 */
export function listModTasks(): Promise<ModTask[]> {
  return invokeCommand('mods_tasks')
}

/** 安装完成下载的本地 ZIP。 */
export function installModTask(id: string): Promise<string> {
  return invokeCommand('mods_task_install', { id })
}

/** 恢复在途任务，或在引擎任务已丢失时重新下载。 */
export function retryModTask(id: string): Promise<void> {
  return invokeCommand('mods_task_retry', { id })
}

/** 停止跟踪业务任务，已安装内容保留。 */
export function forgetModTask(id: string): Promise<void> {
  return invokeCommand('mods_task_forget', { id })
}

/** 由宿主查找模组位置，缺失时让页面显示错误。 */
export function openModFolder(game: string, id: string): Promise<void> {
  return invokeCommand('mods_open_folder', { game, id })
}

/** 删除本地项返回 null，退订返回剩余订阅。失败时刷新实际配置。 */
export function removeMod(
  game: string,
  id: string,
  known: string[],
  keepLocal: boolean,
): Promise<string[] | null> {
  return invokeCommand('mods_remove', { game, id, known, keepLocal })
}

/** 返回 Steam 确认后的订阅列表，失败时由调用方提示重新同步。 */
export function subscribeMod(game: string, id: string): Promise<string[]> {
  return invokeCommand('mods_subscribe', { game, id })
}

/** 宿主返回的注册目录和待确认的迁移清单。 */
export interface ModPaths {
  defaultDir: string
  workshop: string[]
  directories: { roots: string[]; install: string | null }
  count: number | null
  warnings: string[]
  preview: null | {
    source: string
    destination: string
    bytes: number
    available: number
    names: string[]
    token: string
  }
}

/** 路径选择由宿主完成，确认时回传预览摘要。 */
export type ModPathAction =
  | { kind: 'list' | 'add' }
  | { kind: 'remove' | 'open'; path: string }
  | { kind: 'preview'; target: string | null }
  | { kind: 'migrate'; target: string | null; token: string }

/** 操作当前游戏的目录。迁移冲突或 I/O 错误由调用方显示并保留原选择。 */
export function modPaths(
  game: string,
  action: ModPathAction,
  onProgress?: (bytes: number) => void,
): Promise<ModPaths> {
  const progress = hasHost() && onProgress ? new Channel<number>() : undefined
  if (progress && onProgress) progress.onmessage = onProgress
  return invokeCommand('mods_paths', { game, action, progress })
}

/** 宿主确认的工坊批次，完成计数仅统计平台确认的订阅。 */
export interface WorkshopBatch {
  taskId: string
  revision: number
  game: string
  ids: string[]
  completed: number
  state: 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled' | 'interrupted'
}
/** 未核对的依赖阻止批次提交。 */
export interface WorkshopPlan {
  planId: string
  ids: string[]
  unresolved: string[]
}
/** 浏览器预览沿用模拟订阅。 */
export function planWorkshop(game: string, ids: string[]): Promise<WorkshopPlan | null> {
  return hasHost() ? invokeCommand('mods_workshop_plan', { game, ids }) : Promise.resolve(null)
}
/** 仅提交用户已核对的一次性计划。 */
export function enqueueWorkshop(planId: string): Promise<string[]> {
  return invokeCommand('mods_workshop_enqueue', { planId })
}
/** 取消尚未提交的订阅。 */
export function cancelWorkshop(taskId: string): Promise<boolean> {
  return invokeCommand('mods_workshop_cancel', { taskId })
}
/** 读取工坊批次并核对中断记录。 */
export function workshopTasks(): Promise<WorkshopBatch[]> {
  return hasHost() ? invokeCommand('mods_workshop_tasks') : Promise.resolve([])
}
