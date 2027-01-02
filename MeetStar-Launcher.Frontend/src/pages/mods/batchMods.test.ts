import { expect, it, vi, beforeEach } from 'vitest'
import { batchMods } from './batchMods'
import { readActiveMods, removeMod, toggleActiveMod, type ActiveMods } from '../../api/mods'
vi.mock('../../api/mods', () => ({
  readActiveMods: vi.fn(),
  removeMod: vi.fn(),
  toggleActiveMod: vi.fn(),
}))
beforeEach(() => vi.resetAllMocks())
function snapshot(...ids: string[]): ActiveMods {
  return {
    revision: 'test',
    configured: true,
    mods: [],
    packs: [],
    warnings: [],
    subscriptions: [],
    entries: ids.map((id) => ({ id, reference: id, name: id, available: true })),
  }
}
it('按列表顺序去重并在每次停用后重算索引', async () => {
  vi.mocked(readActiveMods)
    .mockResolvedValueOnce(snapshot('a', 'b'))
    .mockResolvedValueOnce(snapshot('b'))
    .mockResolvedValueOnce(snapshot())
  const done = vi.fn()
  await batchMods('demo', ['a', 'a', 'b'], ['a', 'b'], 'disable', false, done)
  expect(vi.mocked(toggleActiveMod).mock.calls).toEqual([
    ['demo', ['a', 'b'], { disableIndex: 0 }],
    ['demo', ['b'], { disableIndex: 0 }],
  ])
  expect(done).toHaveBeenCalledTimes(2)
})
it('外部改动后停止删除', async () => {
  vi.mocked(readActiveMods).mockResolvedValue(snapshot('b'))
  await expect(batchMods('demo', ['a'], ['a'], 'remove', false, vi.fn())).rejects.toThrow(
    'GAME_SETTINGS_CHANGED',
  )
  expect(removeMod).not.toHaveBeenCalled()
})
it('保留副本退订失败时只报告完成项且不触碰后续订阅', async () => {
  vi.mocked(readActiveMods).mockResolvedValue(snapshot())
  vi.mocked(removeMod).mockResolvedValueOnce(['2', '3']).mockRejectedValueOnce(new Error('offline'))
  const done = vi.fn()
  await expect(
    batchMods('demo', ['steam:1', 'steam:2', 'steam:3'], [], 'remove', true, done),
  ).rejects.toThrow('offline')
  expect(removeMod).toHaveBeenCalledTimes(2)
  expect(removeMod).toHaveBeenLastCalledWith('demo', 'steam:2', [], true)
  expect(done.mock.calls).toEqual([['steam:1', ['2', '3']]])
})
