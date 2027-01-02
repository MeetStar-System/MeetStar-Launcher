import type { ResumeSave } from './gameSaves'
import { invokeCommand, hasCommandTransport, hasHost } from './ipc'
import type { AppearanceSettings, LauncherApp } from '../types'

/**
 * 启动器宿主 API 的类型化封装（命令名与 src-tauri/src/commands/ 一一对应）。
 * 浏览器预览时降级为空实现，不影响 UI 预览。
 */
export const isDesktop = hasHost

export async function loadApps(): Promise<LauncherApp[]> {
  if (!hasCommandTransport()) return []
  return invokeCommand<LauncherApp[]>('list_apps')
}

/** 逐条保存一条游戏条目；originalName 供「改名」场景定位旧条目 */
export async function saveApp(app: LauncherApp, originalName?: string): Promise<void> {
  if (!hasCommandTransport()) return
  await invokeCommand('save_app', { app, originalName })
}

/** 从库中移除一条游戏条目 */
export async function removeApp(name: string): Promise<void> {
  if (!hasCommandTransport()) return
  await invokeCommand('remove_app', { name })
}

/** 由宿主扫描并保存新发现的游戏，返回本次入库条目。 */
export async function detectParadoxGames(): Promise<LauncherApp[]> {
  if (!hasCommandTransport()) return []
  return invokeCommand<LauncherApp[]>('scan_games')
}

/** 获取宿主本次会话的运行条目，失败时由界面保留最近快照。 */
export async function runningApps(): Promise<string[]> {
  if (!hasCommandTransport()) return []
  return invokeCommand<string[]>('running_apps')
}

/** 启动前只读检查。不可执行时拒绝，无法核实配置时由调用方展示警告。 */
export async function launchHealth(
  name: string,
  modpack?: string,
): Promise<{ incompatible?: number; unavailable: string[]; unchecked: boolean }> {
  if (!hasHost()) return { unavailable: [], unchecked: false }
  return invokeCommand('launch_health', { name, modpack: modpack ?? null })
}

export async function launchApp(
  name: string,
  modpack?: string,
  developerMode = false,
  resume?: Pick<ResumeSave, 'name' | 'revision'>,
): Promise<void> {
  if (!hasCommandTransport()) {
    console.warn(`[browser] launchApp('${name}') 仅在宿主内可用`)
    return
  }
  await invokeCommand('launch_app', {
    name,
    developerMode,
    ...(resume ? { resume } : {}),
    ...(modpack === undefined ? {} : { modpack }),
  })
}

/** 读取游戏安装目录声明的版本串；没有 launcher-settings.json 时返回 null */
export async function loadGameVersion(executablePath: string): Promise<string | null> {
  if (!hasHost()) return null
  return invokeCommand<string | null>('app_version', { executablePath })
}

/** 读取官方启动器背景或 Steam 横幅，转为供界面使用的图像地址。 */
export async function loadArtwork(executablePath: string, locale: string): Promise<string | null> {
  if (!hasHost()) return null
  const bytes = await invokeCommand<number[] | null>('artwork_get', { executablePath, locale })
  if (!bytes?.length) return null
  const type = bytes[0] === 0x89 ? 'image/png' : 'image/jpeg'
  const image = new Blob([Uint8Array.from(bytes)], { type })
  return URL.createObjectURL(image)
}

const iconRequests = new Map<string, Promise<string | null>>()

/** 同一安装路径共用图标请求。缺图返回 null，读取失败交给组件回退到封面。 */
export function loadGameIcon(executablePath: string): Promise<string | null> {
  if (!hasHost() || !executablePath) return Promise.resolve(null)
  const cached = iconRequests.get(executablePath)
  if (cached) return cached
  const request = invokeCommand<number[] | null>('artwork_get', { executablePath, icon: true })
    .then((bytes) => {
      if (!bytes?.length) {
        iconRequests.delete(executablePath)
        return null
      }
      return (
        'data:image/jpeg;base64,' + btoa(bytes.map((byte) => String.fromCharCode(byte)).join(''))
      )
    })
    .catch((error) => {
      iconRequests.delete(executablePath)
      throw error
    })
  iconRequests.set(executablePath, request)
  return request
}

const logoRequests = new Map<string, Promise<Blob | null>>()

/** 同一路径与语言复用标题图，缺图或读取失败时允许下次重新读取。 */
export function loadGameLogo(executablePath: string, locale: string): Promise<Blob | null> {
  if (!hasHost()) return Promise.resolve(null)
  const key = JSON.stringify([executablePath, locale])
  const cached = logoRequests.get(key)
  if (cached) return cached
  const request = invokeCommand<number[] | null>('artwork_get', {
    executablePath,
    locale,
    logo: true,
  })
    .then((bytes) => {
      if (bytes?.length) return new Blob([Uint8Array.from(bytes)], { type: 'image/png' })
      if (logoRequests.get(key) === request) logoRequests.delete(key)
      return null
    })
    .catch((error) => {
      if (logoRequests.get(key) === request) logoRequests.delete(key)
      throw error
    })
  if (logoRequests.size >= 8) {
    const oldest = logoRequests.keys().next().value
    if (oldest !== undefined) logoRequests.delete(oldest)
  }
  logoRequests.set(key, request)
  return request
}

export async function openConfigFolder(): Promise<void> {
  if (!hasHost()) return
  await invokeCommand('open_config_folder')
}

export async function getConfigPath(): Promise<string> {
  return invokeCommand<string>('config_path')
}

/** 通知原生宿主首屏已经渲染。浏览器预览由调用方跳过这次通知。 */
export async function notifyStartupReady(): Promise<void> {
  await invokeCommand<void>('startup_ready')
}

// ---- 对话框（tauri-plugin-dialog）----

/** 弹出文件选择框；取消时返回 null */
export async function pickExecutable(): Promise<string | null> {
  if (!hasCommandTransport()) return null
  return invokeCommand<string | null>('dialog_pick_executable')
}

export async function pickFolder(): Promise<string | null> {
  if (!hasCommandTransport()) return null
  return invokeCommand<string | null>('dialog_pick_folder')
}

export async function pickImage(): Promise<string | null> {
  if (!hasCommandTransport()) return null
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

/** 切换全局配置来源，宿主初始化副本失败时拒绝切换。 */
export async function setGameConfigShared(shared: boolean): Promise<void> {
  if (hasHost()) await invokeCommand('set_game_config_shared', { shared })
}

export { minimizeWindow, toggleMaximizeWindow, closeWindow } from './windowApi'

export { IpcError, IpcErrorCode } from './ipc'
