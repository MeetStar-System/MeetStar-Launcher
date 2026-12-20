import { expect, it } from 'vitest'
import { tipCountFor, tipFor } from './game-tips'

it('按 slug 命中随机池并回卷', () => {
  expect(tipCountFor('Stellaris')).toBeGreaterThan(0)
  const first = tipFor('Stellaris', 0)
  expect(first).toBeTruthy()
  // nth 越过池尾后回卷，与取模位一致
  expect(tipFor('Stellaris', tipCountFor('Stellaris'))).toBe(first)
})

it('带版本后缀的 Steam 显示名按冒号前主标题回落', () => {
  expect(tipFor('Hearts of Iron IV: Cadet Edition', 0)).toBe(tipFor('Hearts of Iron IV', 0))
  expect(tipCountFor('Hearts of Iron IV: Cadet Edition')).toBe(tipCountFor('Hearts of Iron IV'))
})

it('清单外的游戏返回 null，调用方不渲染', () => {
  expect(tipFor('Not A Paradox Game', 0)).toBeNull()
  expect(tipCountFor('Not A Paradox Game')).toBe(0)
})

it('每游戏随机池不超过 8 条，全部命中清单内容', () => {
  // 抽查三档：热门（Stellaris）、带特殊字符标题、冷门
  for (const name of ['Stellaris', 'Galaxy of Pen & Paper +1', 'Sengoku']) {
    expect(tipCountFor(name)).toBeGreaterThan(0)
    expect(tipCountFor(name)).toBeLessThanOrEqual(8)
    for (let i = 0; i < tipCountFor(name); i++) {
      expect(tipFor(name, i)).toMatch(/^[\s\S]{10,}$/)
    }
  }
})
