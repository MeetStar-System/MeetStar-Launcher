import { invokeCommand, hasHost, IpcError, IpcErrorCode } from './ipc'
import type { LauncherApp } from '../types'

/**
 * 启动器宿主 API 的类型化封装（IPC 方法名与契约一一对应）。
 * 在浏览器中调试时降级为空实现/示例行为，不影响 UI 预览。
 */
export const isDesktop = hasHost

export async function loadApps(): Promise<LauncherApp[]> {
  if (!hasHost()) return []
  return invokeCommand<LauncherApp[]>('apps.load')
}

/** 逐条保存一条游戏条目；originalName 供「改名」场景定位旧条目 */
export async function saveApp(app: LauncherApp, originalName?: string): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('apps.save', { app, originalName })
}

/** 整表保存（兼容旧调用点）：内部逐条提交，改名条目按 originalName 定位 */
export async function saveApps(apps: LauncherApp[]): Promise<void> {
  if (!hasHost()) return
  for (const app of apps) {
    await invokeCommand('apps.save', { app })
  }
}

/** 从库中移除一条游戏条目 */
export async function removeApp(name: string): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('apps.remove', { name })
}

/** 探测本机已安装的 P 社游戏（Steam 库）；只返回候选，不写入配置 */
export async function detectParadoxGames(): Promise<LauncherApp[]> {
  if (!hasHost()) return []
  return invokeCommand<LauncherApp[]>('apps.detectParadox')
}

export async function launchApp(name: string): Promise<void> {
  if (!hasHost()) {
    console.warn(`[browser] launchApp('${name}') 仅在宿主内可用`)
    return
  }
  await invokeCommand('app.launch', { name })
}

/** 读取游戏安装目录声明的版本串；没有 launcher-settings.json 时返回 null */
export async function loadGameVersion(executablePath: string): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('app.version', { executablePath })
}

/** 读取本机 Steam 库的横版背景图（base64）；没有缓存时返回 null */
export async function loadArtwork(executablePath: string, locale: string): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('artwork.get', { executablePath, locale })
}

export async function openConfigFolder(): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('config.openFolder')
}

export async function getConfigPath(): Promise<string> {
  return invokeCommand<string>('config.getPath')
}

// ---- 对话框（宿主原生）----

/** 弹出文件选择框；取消时返回 null */
export async function pickExecutable(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog.pickExecutable')
}

export async function pickFolder(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog.pickFolder')
}

export async function pickImage(): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('dialog.pickImage')
}

// ---- 窗口命令（OrielWeb 内建 win.*，经 Window 句柄现发）----

export { minimizeWindow, toggleMaximizeWindow, closeWindow } from './windowApi'

export { IpcError, IpcErrorCode }
