import { invokeCommand, hasHost } from './ipc'
import type { AppearanceSettings, LauncherApp } from '../types'

/**
 * 启动器宿主 API 的类型化封装（命令名与 src-tauri/src/commands/ 一一对应）。
 * 浏览器预览时降级为空实现，不影响 UI 预览。
 */
export const isDesktop = hasHost

export async function loadApps(): Promise<LauncherApp[]> {
  if (!hasHost()) return []
  return invokeCommand<LauncherApp[]>('list_apps')
}

/** 逐条保存一条游戏条目；originalName 供「改名」场景定位旧条目 */
export async function saveApp(app: LauncherApp, originalName?: string): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('save_app', { app, originalName })
}

/** 整表保存（内部逐条提交，改名条目按 originalName 定位） */
export async function saveApps(apps: LauncherApp[]): Promise<void> {
  if (!hasHost()) return
  for (const app of apps) {
    await invokeCommand('save_app', { app })
  }
}

/** 从库中移除一条游戏条目 */
export async function removeApp(name: string): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('remove_app', { name })
}

/** 探测本机已安装的 P 社游戏（Steam 库）；只返回候选，不写入配置 */
export async function detectParadoxGames(): Promise<LauncherApp[]> {
  if (!hasHost()) return []
  const fresh = await invokeCommand<LauncherApp[]>('scan_games')
  return fresh
}

export async function launchApp(name: string): Promise<void> {
  if (!hasHost()) {
    console.warn(`[browser] launchApp('${name}') 仅在宿主内可用`)
    return
  }
  await invokeCommand('launch_app', { name })
}

/** 读取游戏安装目录声明的版本串；没有 launcher-settings.json 时返回 null */
export async function loadGameVersion(executablePath: string): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('app_version', { executablePath })
}

/** 读取本机 Steam 库的横版背景图（base64）；没有缓存时返回 null */
export async function loadArtwork(executablePath: string, locale: string): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('artwork_get', { executablePath, locale })
}

export async function openConfigFolder(): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('open_config_folder')
}

export async function getConfigPath(): Promise<string> {
  return invokeCommand<string>('config_path')
}

// ---- 对话框（tauri-plugin-dialog）----

/** 弹出文件选择框；取消时返回 null */
export async function pickExecutable(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog_pick_executable')
}

export async function pickFolder(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog_pick_folder')
}

export async function pickImage(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog_pick_image')
}

// ---- 窗口命令（自定义标题栏用，实现在 windowApi.ts）----

/**
 * 整份外观设置拉取。宿主缺席时返回 null，调用方按本地缓存与预览降级启动。
 */
export async function loadAppearance(): Promise<AppearanceSettings | null> {
  if (!hasHost()) return null
  return invokeCommand<AppearanceSettings>('get_appearance')
}

/**
 * 整份外观设置保存。宿主逐字段归一化后落盘并广播 appearance.changed。
 */
export async function saveAppearance(settings: AppearanceSettings): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('save_appearance', { settings })
}

export { minimizeWindow, toggleMaximizeWindow, closeWindow } from './windowApi'

export { IpcError, IpcErrorCode } from './ipc'
