/**
 * 插件系统命令的前端封装。
 *
 * 两段式安装：先 `plugin_install_prepare` 拿预览，用户在对话框里逐项勾选权限，
 * 再 `plugin_install_confirm` 落盘；点拒绝走 `plugin_install_reject` 让宿主清理暂存。
 * 系统文件关联的路径走「取快照 → 逐条确认 → 回执」队列，事件名
 * `plugin.openRequested`。返回形状与 src-tauri/src/plugins/mod.rs 的
 * serde camelCase 结构同形。浏览器预览下（无宿主）各函数返回空值或空数组。
 */

import { hasHost, invokeCommand, IpcError, IpcErrorCode } from './ipc'

/** 一条依赖声明：`optional` 表示缺依赖时跳过安装。 */
export interface Dependency {
  /** 依赖的插件 id */
  id: string
  /** semver 区间 */
  version: string
  /** 缺依赖时跳过 */
  optional: boolean
}

/** 安装预览：对话框据此逐项列出权限与依赖解析结果，用户同意前不落盘。 */
export interface InstallPreview {
  /** 插件 id */
  id: string
  /** 插件名 */
  name: string
  /** 版本号 */
  version: string
  /** 清单声明的权限项 */
  permissions: string[]
  /** 清单声明的依赖 */
  dependencies: Dependency[]
  /** 清单声明要订阅的事件主题 */
  subscribes: string[]
  /** 依赖解析后的安装顺序 */
  resolvedOrder: string[]
  /** 缺失的必需依赖 */
  missingRequired: string[]
  /** 被跳过安装的非必需依赖 */
  skippedOptional: string[]
}

/** 已安装插件的对外形状。 */
export interface InstalledPlugin {
  /** 插件 id */
  id: string
  /** 插件名 */
  name: string
  /** 版本号 */
  version: string
  /** 安装时实际授予的权限项 */
  grantedPermissions: string[]
  /** 是否接收事件并允许调用导出函数 */
  enabled: boolean
}

/** 已安装插件的展示信息，字段名与 InstalledPlugin 一致。 */
export type InstalledPluginInfo = InstalledPlugin

/** `plugin_invoke` 的返回形状：宿主能力调用结果由宿主 JSON 值承载。 */
export interface PluginInvokeResult {
  /** 插件导出函数的返回码 */
  returnCode: number
  /** 宿主能力调用结果，形状由具体导出函数决定 */
  hostResult: unknown
}

/**
 * 权限项到语言包 key 的映射。
 *
 * 安装对话框逐项列出 `permissionKeys()` 里的 7 项，用这里的 key 取中文名与说明；
 * 宿主侧 GRANTABLE_PERMISSIONS 与这份清单顺序一致。
 */
export const PERMISSION_LABEL_KEYS: Record<string, string> = {
  'network:fetch': 'plugins.perm.networkFetch',
  'clipboard:read': 'plugins.perm.clipboardRead',
  'filesystem:read': 'plugins.perm.filesystemRead',
  'filesystem:write': 'plugins.perm.filesystemWrite',
  'bus:subscribe': 'plugins.perm.busSubscribe',
  'bus:publish': 'plugins.perm.busPublish',
  'log:write': 'plugins.perm.logWrite',
}

/** 权限项清单，顺序固定，供安装对话框逐项渲染。 */
export function permissionKeys(): string[] {
  return Object.keys(PERMISSION_LABEL_KEYS)
}

/** 空的安装预览：浏览器预览降级用，字段齐全保证对话框可渲染。 */
function emptyPreview(): InstallPreview {
  return {
    id: '',
    name: '',
    version: '',
    permissions: [],
    dependencies: [],
    subscribes: [],
    resolvedOrder: [],
    missingRequired: [],
    skippedOptional: [],
  }
}

/** 选择并校验 `.mslplugin` 包，返回安装预览。 */
export async function preparePluginInstall(packagePath: string): Promise<InstallPreview> {
  if (!hasHost()) return emptyPreview()
  return invokeCommand<InstallPreview>('plugin_install_prepare', { packagePath })
}

/** 用户同意安装；`grantedPermissions` 是安装对话框勾选的权限项。 */
export async function confirmPluginInstall(grantedPermissions: string[]): Promise<InstalledPlugin> {
  if (!hasHost()) {
    return { id: '', name: '', version: '', grantedPermissions: [], enabled: true }
  }
  return invokeCommand<InstalledPlugin>('plugin_install_confirm', { grantedPermissions })
}

/**
 * 用户拒绝安装。
 *
 * 宿主清理暂存并返回 `PLUGIN_USER_REJECTED`，这是用户主动拒绝的正常路径，
 * 此处静默吞掉；其余错误码照常抛出，交给调用方提示。
 */
export async function rejectPluginInstall(): Promise<void> {
  if (!hasHost()) return
  try {
    await invokeCommand<void>('plugin_install_reject')
  } catch (error) {
    if (error instanceof IpcError && error.code === IpcErrorCode.PLUGIN_USER_REJECTED) return
    throw error
  }
}

/** 读取已安装插件列表。 */
export async function listPlugins(): Promise<InstalledPlugin[]> {
  if (!hasHost()) return []
  return invokeCommand<InstalledPlugin[]>('plugin_list')
}

/** 保存插件启停状态；浏览器预览没有已安装插件，返回 null。 */
export async function setPluginEnabled(
  pluginId: string,
  enabled: boolean,
): Promise<InstalledPlugin | null> {
  if (!hasHost()) return null
  return invokeCommand<InstalledPlugin>('plugin_set_enabled', { pluginId, enabled })
}

/** 卸载插件。 */
export async function uninstallPlugin(pluginId: string): Promise<void> {
  if (!hasHost()) return
  await invokeCommand<void>('plugin_uninstall', { pluginId })
}

/** 调用插件导出函数；`argsJson` 缺省时宿主按 `{}` 处理。 */
export async function invokePlugin(
  pluginId: string,
  exportName: string,
  argsJson?: string,
): Promise<PluginInvokeResult> {
  if (!hasHost()) return { returnCode: 0, hostResult: null }
  return invokeCommand<PluginInvokeResult>('plugin_invoke', {
    pluginId,
    export: exportName,
    argsJson,
  })
}

/** 打开系统文件选择框挑插件包；用户取消时返回 null。 */
export async function pickPluginPackage(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog_pick_plugin')
}

/**
 * 取系统文件关联带来的待安装路径快照；队列不清空，处理完一条调
 * `completePendingPluginPath` 回执。浏览器预览返回空数组。
 */
export async function takePendingPluginPaths(): Promise<string[]> {
  if (!hasHost()) return []
  return invokeCommand<string[]>('plugin_take_pending_path')
}

/** 回执一条已处理的插件包路径；浏览器预览返回 false。 */
export async function completePendingPluginPath(path: string): Promise<boolean> {
  if (!hasHost()) return false
  return invokeCommand<boolean>('plugin_take_complete', { path })
}
