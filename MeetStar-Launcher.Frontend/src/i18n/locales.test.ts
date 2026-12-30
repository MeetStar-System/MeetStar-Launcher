import { describe, expect, it } from 'vitest'
import zhCN from './locales/zh-CN'
import enUS from './locales/en-US'
import { workshopTagLabel } from './index'

/** 把嵌套语言包拍平成 `a.b.c` 形式的 key 列表 */
function flatten(source: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(source).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return value !== null && typeof value === 'object'
      ? flatten(value as Record<string, unknown>, path)
      : [path]
  })
}

describe('语言包', () => {
  const zhKeys = flatten(zhCN).sort()
  const enKeys = flatten(enUS).sort()

  it('中英两份 key 完全一致', () => {
    expect(enKeys).toEqual(zhKeys)
  })

  it('没有空文案', () => {
    for (const [locale, pack] of [
      ['zh-CN', zhCN],
      ['en-US', enUS],
    ] as const) {
      const empties = flatten(pack).filter((path) => {
        const value = path
          .split('.')
          .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], pack)
        return typeof value !== 'string' || value.trim() === ''
      })
      expect(empties, `${locale} 的空文案`).toEqual([])
    }
  })
})

it('工坊标签按语言显示并保留未翻译的原值', () => {
  expect(workshopTagLabel('zh-CN', 'events')).toBe('事件')
  expect(workshopTagLabel('zh-CN', 'Water & Sewage')).toBe('供水与排污')
  expect(workshopTagLabel('zh-CN', '3.0.11')).toBe('3.0.11')
  expect(workshopTagLabel('zh-CN', 'constructor')).toBe('constructor')
  expect(workshopTagLabel('en-US', 'Gameplay')).toBe('Gameplay')
})
