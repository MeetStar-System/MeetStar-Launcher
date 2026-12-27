import { afterEach, expect, it, vi } from 'vitest'
import * as api from '../../api/mods'
import { missingChoices, subscribeSelection } from './installQueue'
import { rememberWorkshop, workshopFilters, workshopScroll } from './modFilters'

afterEach(() => {
  vi.restoreAllMocks()
})
const choices = ['1', '2', '3', '4'].map((id) => ({ id, title: 'steam:' + id }))
it('补全只提取缺失且合法的 Steam 引用，去重并保留加载顺序', () => {
  expect(
    missingChoices(
      [
        'steam:2',
        'local:1',
        'steam:2',
        'steam:1',
        'steam:3',
        'steam:0',
        'paradox:4',
        'steam:18446744073709551616',
      ],
      new Map([['steam:1', { name: 'A', isAvailable: true }]]),
    ),
  ).toEqual(choices.slice(1, 3))
})
it('跳过已订阅项，单项失败后继续，停止保留剩余项', async () => {
  vi.spyOn(api, 'steamSubscriptions').mockResolvedValue(['1'])
  const send = vi
    .spyOn(api, 'subscribeMod')
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValue(['1', '3'])
  const complete = vi.fn(),
    failed = vi.fn()
  await subscribeSelection('A', choices, {
    complete,
    failed,
    current: vi.fn(),
    stopped: () => complete.mock.calls.length === 2,
  })
  expect(send.mock.calls).toEqual([
    ['A', '2'],
    ['A', '3'],
  ])
  expect(failed.mock.calls[0][0]).toBe('2')
  expect(complete.mock.calls.map(([id]) => id)).toEqual(['1', '3'])
})
it('订阅同步失败时保留选择且不发送写入', async () => {
  vi.spyOn(api, 'steamSubscriptions').mockRejectedValue(new Error('offline'))
  const send = vi.spyOn(api, 'subscribeMod')
  await expect(
    subscribeSelection('A', choices, {
      complete: vi.fn(),
      failed: vi.fn(),
      current: vi.fn(),
      stopped: () => false,
    }),
  ).rejects.toThrow('offline')
  expect(send).not.toHaveBeenCalled()
})
it('查询条件和滚动位置按游戏分开，重新搜索回到顶部，越界页码恢复默认值', () => {
  const request = { query: 'demo', sort: 'recent' as const, page: 3, tag: 'Map' }
  rememberWorkshop('A', request)
  workshopScroll('A', 144)
  expect(workshopFilters('A')).toEqual(request)
  expect(workshopFilters('B').query).toBe('')
  expect(workshopScroll('B')).toBe(0)
  rememberWorkshop('A', { ...request, page: 1001 })
  expect(workshopScroll('A')).toBe(0)
  expect(workshopFilters('A').page).toBe(1)
  localStorage.removeItem('mods.workshop.A')
})
