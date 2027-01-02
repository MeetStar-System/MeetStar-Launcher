import { it, expect } from 'vitest'
import { dropGroup, dropMod } from './usePackDrag'

it('跨栏拖放只改草稿，按插入位置加入或移除', () => {
  const ids = ['a', 'b']
  expect(dropMod([], 'a', true, 0, true)).toEqual(['a'])
  expect(dropMod(ids, 'x', true, 1, true)).toEqual(['a', 'x', 'b'])
  expect(dropMod(ids, 'a', false, 0, true)).toEqual(['b'])
  expect(dropMod(ids, 'x', false, 0, true)).toBe(ids)
  expect(ids).toEqual(['a', 'b'])
})
it('同栏按间隙移动，原位不重排，禁止排序时只追加', () => {
  const ids = ['a', 'b', 'c']
  expect(dropMod(ids, 'a', true, 3, true)).toEqual(['b', 'c', 'a'])
  expect(dropMod(ids, 'c', true, 0, true)).toEqual(['c', 'a', 'b'])
  expect(dropMod(ids, 'b', true, 2, true)).toBe(ids)
  expect(dropMod(ids, 'c', true, 0, false)).toBe(ids)
  expect(dropMod(ids, 'd', true, 0, false)).toEqual([...ids, 'd'])
})

it('批量拖动保持列表顺序，扣除源间隙，超限时保留草稿', () => {
  const ids = ['a', 'b', 'c', 'd']
  expect(dropGroup(ids, ['b', 'd'], true, 0, true, 4)).toEqual(['b', 'd', 'a', 'c'])
  expect(dropGroup(ids, ['a', 'c'], true, 4, true, 4)).toEqual(['b', 'd', 'a', 'c'])
  expect(dropGroup(ids, ['a', 'c'], false, 0, true, 4)).toEqual(['b', 'd'])
  expect(dropGroup(ids, ['x', 'y', 'x'], true, 2, true, 6)).toEqual(['a', 'b', 'x', 'y', 'c', 'd'])
  expect(dropGroup(ids, ['x', 'y'], true, 2, true, 5)).toBe(ids)
  expect(dropGroup(ids, ['a', 'b'], true, 4, false, 4)).toBe(ids)
})
