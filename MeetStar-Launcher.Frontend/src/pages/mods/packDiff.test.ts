import { expect, it } from 'vitest'
import { packDiff } from './packDiff'

it('共同项按相对顺序比较，区分同编号的不同来源与锁定变化', () => {
  const before = ['steam:1', 'steam:2', 'steam:3']
  const preview = {
    token: 'test',
    current: { number: 1, timestamp: 0, pack: { name: 'a', modIds: before }, locks: null },
    candidate: { name: 'b', modIds: ['paradox:2', 'steam:1', 'steam:3'] },
    locks: null,
    items: [],
  }
  expect(packDiff(preview)).toMatchObject({ added: ['paradox:2'], removed: ['steam:2'], moved: [] })
  preview.candidate.modIds = ['steam:2', 'steam:1', 'steam:3']
  expect(packDiff(preview).moved).toEqual(['steam:2'])
  const locks = { 'steam:1': 'a', 'steam:2': 'b', 'steam:3': 'c' }
  expect(packDiff({ ...preview, locks }).lockChanged).toBe(true)
  expect(
    packDiff({
      ...preview,
      current: { ...preview.current, locks },
      locks: { ...locks, 'steam:2': 'd' },
    }).changed,
  ).toEqual(['steam:2'])
})
