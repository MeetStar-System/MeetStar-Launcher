import { invokeCommand } from './ipc'
import type { LauncherApp, ModAnalysis, Modpack, ModpackRevision, ModState } from '../types'

/** 当前有 Mod 管理适配的游戏。 */
export function supportsMods(app: LauncherApp): boolean {
  return /(?:^|[\\/])hoi4(?:\.exe)?$/i.test(app.executablePath)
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

/** 分析草稿依赖与文件覆盖风险。 */
export function analyzeMods(game: string, pack: Modpack): Promise<ModAnalysis> {
  return invokeCommand('mods_analyze', { game, pack })
}

/** 获取整合包不可变修订记录。 */
export function modpackHistory(game: string, name: string): Promise<ModpackRevision[]> {
  return invokeCommand('modpack_history', { game, name })
}

/** 保存当前模组的独立内容快照。 */
export function lockModpack(game: string, name: string): Promise<Modpack[]> {
  return invokeCommand('modpack_lock', { game, name })
}

/** 从历史修订追加恢复记录。 */
export function rollbackModpack(game: string, name: string, number: number): Promise<Modpack[]> {
  return invokeCommand('modpack_rollback', { game, name, number })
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

/** 导入社区整合包清单，取消时返回 null。 */
export function importModpack(game: string): Promise<Modpack | null> {
  return invokeCommand('modpack_import', { game })
}

/** 导出已保存的整合包，取消时返回 false。 */
export function exportModpack(
  game: string,
  name: string,
  referencesOnly = false,
): Promise<boolean> {
  return invokeCommand('modpack_export', { game, name, referencesOnly })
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
