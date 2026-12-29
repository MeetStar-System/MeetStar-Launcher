import { expect, it, vi } from 'vitest'
import { loadGameLogo } from './bridge'
import { invokeCommand } from './ipc'

vi.mock('./ipc', () => ({
  hasHost: () => true,
  invokeCommand: vi.fn(),
}))

it('标题图合并并发读取，按语言隔离，缺图和失败后重试', async () => {
  const read = vi.mocked(invokeCommand)
  read
    .mockResolvedValueOnce([1])
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('读取失败'))
    .mockResolvedValueOnce([2])
  const first = loadGameLogo('game.exe', 'zh-CN')
  expect(loadGameLogo('game.exe', 'zh-CN')).toBe(first)
  expect(await first).toBeInstanceOf(Blob)
  expect(await loadGameLogo('game.exe', 'en-US')).toBeNull()
  await expect(loadGameLogo('game.exe', 'en-US')).rejects.toThrow('读取失败')
  expect(await loadGameLogo('game.exe', 'en-US')).toBeInstanceOf(Blob)
  expect(loadGameLogo('game.exe', 'zh-CN')).toBe(first)
  expect(read).toHaveBeenCalledTimes(4)
})
