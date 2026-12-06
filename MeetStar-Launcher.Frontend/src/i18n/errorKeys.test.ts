import { describe, expect, it } from 'vitest'
import zhCN from './locales/zh-CN'
import enUS from './locales/en-US'
import { errorCodeToKey, FALLBACK_ERROR_KEY, mappedErrorKeys } from './errorKeys'
import { IpcErrorCode } from '../api/ipc'

/** 按 `a.b.c` 点路径取词条；缺任意一层返回 undefined。 */
function pick(pack: Record<string, unknown>, path: string): string | undefined {
  let node: unknown = pack
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object' || !(part in (node as Record<string, unknown>))) {
      return undefined
    }
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : undefined
}

describe('错误码到词条', () => {
  it('每个错误码都有对应的词条 key', () => {
    const missing = Object.values(IpcErrorCode).filter((code) => errorCodeToKey(code) === null)
    expect(missing).toEqual([])
  })

  it('每条映射在两种语言里都有非空文案', () => {
    for (const key of mappedErrorKeys()) {
      for (const [locale, pack] of [
        ['zh-CN', zhCN],
        ['en-US', enUS],
      ] as const) {
        const text = pick(pack as unknown as Record<string, unknown>, key)
        expect(text, `${locale} 缺少 ${key}`).toBeTruthy()
        expect(text?.trim(), `${locale} 的 ${key} 是空文案`).not.toBe('')
      }
    }
  })

  it('兜底 key 本身可用', () => {
    expect(pick(zhCN as unknown as Record<string, unknown>, FALLBACK_ERROR_KEY)).toBeTruthy()
    expect(pick(enUS as unknown as Record<string, unknown>, FALLBACK_ERROR_KEY)).toBeTruthy()
  })

  it('未知错误码返回 null，交给调用方回退宿主 message', () => {
    expect(errorCodeToKey(undefined)).toBeNull()
    expect(errorCodeToKey('NOT_A_REAL_CODE')).toBeNull()
  })

  it('带占位符的词条声明了它需要的变量', () => {
    // appNotFound 是唯一带变量的错误词条；漏了占位就无法把游戏名带进提示
    const zh = pick(zhCN as unknown as Record<string, unknown>, 'error.appNotFound')
    const en = pick(enUS as unknown as Record<string, unknown>, 'error.appNotFound')
    expect(zh).toContain('{name}')
    expect(en).toContain('{name}')
  })
})
