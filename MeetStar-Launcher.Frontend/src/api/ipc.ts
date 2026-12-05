/**
 * OrielWeb IPC 通道（Electron invoke/handle 风格）。
 * 协议契约见主仓 contracts/README.md；命令名与宿主 [OrielCommand] 一一对应。
 *
 * 从 chrome.webview.postMessage 自研桥迁移到 @orielweb/api：
 *   invoke(method, params) 语义不变；错误码从宿主 OrielIpcException.Code 带出（e.code）。
 */

import { invoke, isTauri } from '@orielweb/api/core'

/**
 * 稳定错误码 —— 前端按 code 分支，不依赖 message 文本。
 * 全部来自宿主（AccountClient.AccountFault.Code 与命令层的 OrielIpcException）。
 */
export const IpcErrorCode = {
  INVALID_REQUEST: 'INVALID_REQUEST',
  INVALID_PARAMS: 'INVALID_PARAMS',
  METHOD_NOT_FOUND: 'METHOD_NOT_FOUND',
  APP_NOT_FOUND: 'APP_NOT_FOUND',
  EXECUTABLE_NOT_FOUND: 'EXECUTABLE_NOT_FOUND',
  CONFIG_IO: 'CONFIG_IO',
  INTERNAL: 'INTERNAL',
  NOT_IN_WEBVIEW: 'NOT_IN_WEBVIEW',

  // 账户（account.*）
  ACCOUNT_UNAVAILABLE: 'ACCOUNT_UNAVAILABLE',
  ACCOUNT_INVALID_CREDENTIALS: 'ACCOUNT_INVALID_CREDENTIALS',
  ACCOUNT_SESSION_EXPIRED: 'ACCOUNT_SESSION_EXPIRED',
  ACCOUNT_NETWORK: 'ACCOUNT_NETWORK',
  ACCOUNT_SERVER: 'ACCOUNT_SERVER',
  ACCOUNT_STORAGE: 'ACCOUNT_STORAGE',
  ACCOUNT_UNSUPPORTED: 'ACCOUNT_UNSUPPORTED',
  ACCOUNT_VERIFICATION_REQUIRED: 'ACCOUNT_VERIFICATION_REQUIRED',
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

/** 归一化宿主异常 → IpcError（保留 code）。mock handler 与真实通道都可能抛普通对象。 */
function wrapError(error: unknown): IpcError {
  if (error instanceof IpcError) return error
  if (error instanceof Error) {
    const code = (error as Error & { code?: string }).code
    return new IpcError(code, error.message)
  }
  // mock handler 抛 { code, message } 普通对象：属性原样保留
  if (error && typeof error === 'object') {
    const shaped = error as { code?: string; message?: string }
    return new IpcError(shaped.code, shaped.message ?? String(error))
  }
  return new IpcError(IpcErrorCode.INTERNAL, String(error))
}

/** 是否运行在 OrielWeb 宿主内（浏览器预览时 false，走降级分支）。 */
export function hasHost(): boolean {
  return isTauri()
}

/** 调用一个 IPC 命令；命令名与宿主 [OrielCommand] 契约一致。失败 reject IpcError。 */
export async function invokeCommand<T>(method: string, params?: unknown): Promise<T> {
  if (!hasHost()) {
    throw new IpcError(IpcErrorCode.NOT_IN_WEBVIEW, '不在 OrielWeb 宿主中运行')
  }
  const args = (params === undefined ? undefined : params) as InvokeArgs
  try {
    return await invoke<T>(method, args)
  } catch (error) {
    throw wrapError(error)
  }
}

export { invoke as orielInvoke }
