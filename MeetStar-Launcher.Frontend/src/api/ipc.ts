/**
 * Tauri IPC 通道。
 *
 * 命令名与 src-tauri/src/commands/ 下的 #[tauri::command] 一一对应；
 * 失败值是 Rust Result::Err 的序列化串，稳定码前缀（APP_NOT_FOUND: 等）
 * 在这里剥出来挂到 IpcError.code，前端按 code 分支不依赖文案。
 */

import { invoke, isTauri } from '@tauri-apps/api/core'

/**
 * 稳定错误码 —— 前端按 code 分支，不依赖 message 文本。
 * 来源：src-tauri 命令层的错误串前缀与 account_invoke 的错误码。
 */
export const IpcErrorCode = {
  INVALID_REQUEST: 'INVALID_REQUEST',
  INVALID_PARAMS: 'INVALID_PARAMS',
  METHOD_NOT_FOUND: 'METHOD_NOT_FOUND',
  GAME_SETTINGS_PARTIAL: 'GAME_SETTINGS_PARTIAL',
  GAME_CONFIG_UNVERIFIED: 'GAME_CONFIG_UNVERIFIED',
  GAME_SETTINGS_ARGUMENT: 'GAME_SETTINGS_ARGUMENT',
  GAME_SETTINGS_IO: 'GAME_SETTINGS_IO',
  GAME_SETTINGS_INVALID: 'GAME_SETTINGS_INVALID',
  SAVE_EXISTS: 'SAVE_EXISTS',
  SAVE_IO: 'SAVE_IO',
  SAVE_CHANGED: 'SAVE_CHANGED',
  GAME_SETTINGS_CHANGED: 'GAME_SETTINGS_CHANGED',
  PROJECT_OPEN_FAILED: 'PROJECT_OPEN_FAILED',
  STEAM_NEWS_UNAVAILABLE: 'STEAM_NEWS_UNAVAILABLE',
  STEAM_NEWS_OPEN_FAILED: 'STEAM_NEWS_OPEN_FAILED',
  APP_NOT_FOUND: 'APP_NOT_FOUND',
  PROCESS_QUERY_FAILED: 'PROCESS_QUERY_FAILED',
  APP_ALREADY_RUNNING: 'APP_ALREADY_RUNNING',
  EXECUTABLE_NOT_FOUND: 'EXECUTABLE_NOT_FOUND',
  CONFIG_IO: 'CONFIG_IO',
  MOD_PATH_INVALID: 'MOD_PATH_INVALID',
  MOD_PATH_SPACE: 'MOD_PATH_SPACE',
  MOD_PATH_CHANGED: 'MOD_PATH_CHANGED',
  MOD_PATH_RECOVERY: 'MOD_PATH_RECOVERY',
  MOD_PROTECTED: 'MOD_PROTECTED',
  MOD_COPY_FAILED: 'MOD_COPY_FAILED',
  MOD_SUBSCRIBE_FAILED: 'MOD_SUBSCRIBE_FAILED',
  MOD_UNSUBSCRIBE_FAILED: 'MOD_UNSUBSCRIBE_FAILED',
  MOD_IO: 'MOD_IO',
  MOD_INVALID: 'MOD_INVALID',
  MOD_GAME_RUNNING: 'MOD_GAME_RUNNING',
  MOD_MISSING: 'MOD_MISSING',
  MOD_UNSUPPORTED: 'MOD_UNSUPPORTED',
  INTERNAL: 'INTERNAL',
  NOT_IN_WEBVIEW: 'NOT_IN_WEBVIEW',

  // 账户（account_invoke）
  ACCOUNT_UNAVAILABLE: 'ACCOUNT_UNAVAILABLE',
  ACCOUNT_NOT_CONFIGURED: 'ACCOUNT_NOT_CONFIGURED',
  ACCOUNT_INVALID_CREDENTIALS: 'ACCOUNT_INVALID_CREDENTIALS',
  ACCOUNT_SESSION_EXPIRED: 'ACCOUNT_SESSION_EXPIRED',
  ACCOUNT_NETWORK: 'ACCOUNT_NETWORK',
  ACCOUNT_SERVER: 'ACCOUNT_SERVER',
  ACCOUNT_STORAGE: 'ACCOUNT_STORAGE',
  ACCOUNT_UNSUPPORTED: 'ACCOUNT_UNSUPPORTED',
  ACCOUNT_VERIFICATION_REQUIRED: 'ACCOUNT_VERIFICATION_REQUIRED',

  // 下载器（downloader_invoke）
  DOWNLOADER_UNAVAILABLE: 'DOWNLOADER_UNAVAILABLE',
  DOWNLOADER_INVALID_URL: 'DOWNLOADER_INVALID_URL',
  DOWNLOADER_INVALID_PATH: 'DOWNLOADER_INVALID_PATH',
  DOWNLOADER_INVALID_PARAMS: 'DOWNLOADER_INVALID_PARAMS',
  DOWNLOADER_NETWORK: 'DOWNLOADER_NETWORK',
  DOWNLOADER_SERVER: 'DOWNLOADER_SERVER',
  DOWNLOADER_IO: 'DOWNLOADER_IO',
  DOWNLOADER_TASK_NOT_FOUND: 'DOWNLOADER_TASK_NOT_FOUND',
  DOWNLOADER_TARGET_EXISTS: 'DOWNLOADER_TARGET_EXISTS',
  DOWNLOADER_CHECKSUM_MISMATCH: 'DOWNLOADER_CHECKSUM_MISMATCH',
  DOWNLOADER_CANCELLED: 'DOWNLOADER_CANCELLED',
  DOWNLOADER_INTERNAL: 'DOWNLOADER_INTERNAL',

  // 插件（第二期接入，本期先登记错误码）
  PLUGIN_PACKAGE_INVALID: 'PLUGIN_PACKAGE_INVALID',
  PLUGIN_MANIFEST_INVALID: 'PLUGIN_MANIFEST_INVALID',
  PLUGIN_ALREADY_INSTALLED: 'PLUGIN_ALREADY_INSTALLED',
  PLUGIN_NOT_FOUND: 'PLUGIN_NOT_FOUND',
  PLUGIN_DISABLED: 'PLUGIN_DISABLED',
  PLUGIN_USER_REJECTED: 'PLUGIN_USER_REJECTED',
  PLUGIN_PERMISSION_DENIED: 'PLUGIN_PERMISSION_DENIED',
  PLUGIN_DEPENDENCY_MISSING: 'PLUGIN_DEPENDENCY_MISSING',
  PLUGIN_DEPENDENCY_CONFLICT: 'PLUGIN_DEPENDENCY_CONFLICT',
  PLUGIN_DEPENDENCY_CYCLE: 'PLUGIN_DEPENDENCY_CYCLE',
  PLUGIN_LAUNCHER_VERSION: 'PLUGIN_LAUNCHER_VERSION',
  PLUGIN_WASM_FAILED: 'PLUGIN_WASM_FAILED',

  // 日志
  LOG_READ_DENIED: 'LOG_READ_DENIED',
} as const

/** 宿主错误：message 是文案，code 是机器可判错误码（宿主没给时 undefined）。 */
export class IpcError extends Error {
  readonly code?: string

  constructor(code: string | undefined, message: string) {
    super(message)
    this.name = 'IpcError'
    this.code = code
  }
}

type InvokeArgs = Record<string, unknown> | undefined

/**
 * Rust 侧错误串形如 "APP_NOT_FOUND: 找不到应用「x」。"；
 * 已知前缀剥成 code，其余整串进 message、code 记 INTERNAL。
 */
const STABLE_CODES: readonly string[] = [
  IpcErrorCode.GAME_SETTINGS_PARTIAL,
  IpcErrorCode.GAME_CONFIG_UNVERIFIED,
  IpcErrorCode.GAME_SETTINGS_ARGUMENT,
  IpcErrorCode.GAME_SETTINGS_IO,
  IpcErrorCode.GAME_SETTINGS_INVALID,
  IpcErrorCode.GAME_SETTINGS_CHANGED,
  IpcErrorCode.SAVE_EXISTS,
  IpcErrorCode.SAVE_IO,
  IpcErrorCode.SAVE_CHANGED,
  IpcErrorCode.PROJECT_OPEN_FAILED,
  IpcErrorCode.STEAM_NEWS_UNAVAILABLE,
  IpcErrorCode.STEAM_NEWS_OPEN_FAILED,
  IpcErrorCode.APP_NOT_FOUND,
  IpcErrorCode.PROCESS_QUERY_FAILED,
  IpcErrorCode.APP_ALREADY_RUNNING,
  IpcErrorCode.EXECUTABLE_NOT_FOUND,
  IpcErrorCode.CONFIG_IO,
  IpcErrorCode.MOD_PATH_INVALID,
  IpcErrorCode.MOD_PATH_SPACE,
  IpcErrorCode.MOD_PATH_CHANGED,
  IpcErrorCode.MOD_PATH_RECOVERY,
  IpcErrorCode.MOD_PROTECTED,
  IpcErrorCode.MOD_COPY_FAILED,
  IpcErrorCode.MOD_SUBSCRIBE_FAILED,
  IpcErrorCode.MOD_UNSUBSCRIBE_FAILED,
  IpcErrorCode.MOD_IO,
  IpcErrorCode.MOD_INVALID,
  IpcErrorCode.MOD_GAME_RUNNING,
  IpcErrorCode.MOD_MISSING,
  IpcErrorCode.MOD_UNSUPPORTED,
  IpcErrorCode.METHOD_NOT_FOUND,
  IpcErrorCode.ACCOUNT_UNAVAILABLE,
  IpcErrorCode.ACCOUNT_NOT_CONFIGURED,
  IpcErrorCode.ACCOUNT_INVALID_CREDENTIALS,
  IpcErrorCode.ACCOUNT_SESSION_EXPIRED,
  IpcErrorCode.ACCOUNT_NETWORK,
  IpcErrorCode.ACCOUNT_SERVER,
  IpcErrorCode.ACCOUNT_STORAGE,
  IpcErrorCode.ACCOUNT_UNSUPPORTED,
  IpcErrorCode.ACCOUNT_VERIFICATION_REQUIRED,
  IpcErrorCode.DOWNLOADER_UNAVAILABLE,
  IpcErrorCode.DOWNLOADER_INVALID_URL,
  IpcErrorCode.DOWNLOADER_INVALID_PATH,
  IpcErrorCode.DOWNLOADER_INVALID_PARAMS,
  IpcErrorCode.DOWNLOADER_NETWORK,
  IpcErrorCode.DOWNLOADER_SERVER,
  IpcErrorCode.DOWNLOADER_IO,
  IpcErrorCode.DOWNLOADER_TASK_NOT_FOUND,
  IpcErrorCode.DOWNLOADER_TARGET_EXISTS,
  IpcErrorCode.DOWNLOADER_CHECKSUM_MISMATCH,
  IpcErrorCode.DOWNLOADER_CANCELLED,
  IpcErrorCode.DOWNLOADER_INTERNAL,
  IpcErrorCode.PLUGIN_PACKAGE_INVALID,
  IpcErrorCode.PLUGIN_MANIFEST_INVALID,
  IpcErrorCode.PLUGIN_ALREADY_INSTALLED,
  IpcErrorCode.PLUGIN_NOT_FOUND,
  IpcErrorCode.PLUGIN_DISABLED,
  IpcErrorCode.PLUGIN_USER_REJECTED,
  IpcErrorCode.PLUGIN_PERMISSION_DENIED,
  IpcErrorCode.PLUGIN_DEPENDENCY_MISSING,
  IpcErrorCode.PLUGIN_DEPENDENCY_CONFLICT,
  IpcErrorCode.PLUGIN_DEPENDENCY_CYCLE,
  IpcErrorCode.PLUGIN_LAUNCHER_VERSION,
  IpcErrorCode.PLUGIN_WASM_FAILED,
  IpcErrorCode.LOG_READ_DENIED,
]

function parseHostError(raw: string): IpcError {
  for (const code of STABLE_CODES) {
    if (raw.startsWith(code + ':')) {
      return new IpcError(code, raw.slice(code.length + 1).trim())
    }
  }
  return new IpcError(IpcErrorCode.INTERNAL, raw)
}

/** 归一化宿主异常 → IpcError（保留 code）。 */
function wrapError(error: unknown): IpcError {
  if (error instanceof IpcError) return error
  if (error instanceof Error) {
    const code = (error as Error & { code?: string }).code
    return new IpcError(code, error.message)
  }
  if (typeof error === 'string') return parseHostError(error)
  if (error && typeof error === 'object') {
    const shaped = error as { code?: string; message?: string }
    if (shaped.code) return new IpcError(shaped.code, shaped.message ?? String(error))
    if (typeof shaped.message === 'string') return parseHostError(shaped.message)
  }
  return new IpcError(IpcErrorCode.INTERNAL, String(error))
}

/** 是否运行在 Tauri 宿主内（浏览器预览时 false，走降级分支）。 */
export function hasHost(): boolean {
  return isTauri()
}

/** 原生宿主和浏览器模拟宿主都可接收业务命令。 */
export function hasCommandTransport(): boolean {
  return hasHost() || mockDispatcher !== null
}

/** 调用一个 command；命令名与 src-tauri 的 #[tauri::command] 契约一致。失败 reject IpcError。 */
export async function invokeCommand<T>(method: string, params?: unknown): Promise<T> {
  if (mockDispatcher) {
    // mock 宿主已装（浏览器预览/单测）：UI 走完整 invoke 链路而非各 api 模块的空实现
    try {
      return (await mockDispatcher(method, params)) as T
    } catch (error) {
      throw wrapError(error)
    }
  }
  if (!hasHost()) {
    throw new IpcError(IpcErrorCode.NOT_IN_WEBVIEW, '不在 Tauri 宿主中运行')
  }
  const args = (params === undefined ? undefined : params) as InvokeArgs
  try {
    return await invoke<T>(method, args)
  } catch (error) {
    throw wrapError(error)
  }
}

type MockDispatcher = (method: string, params: unknown) => Promise<unknown>

let mockDispatcher: MockDispatcher | null = null

/**
 * 装 mock 宿主（mock.ts 调用）。必须在 createApp 之前调用：
 * 装上后 invokeCommand 全部走 mock 链路，hasHost() 只反映真实环境。
 */
export function setMockDispatcher(dispatcher: MockDispatcher | null): void {
  mockDispatcher = dispatcher
}

export { invoke as tauriInvoke }
