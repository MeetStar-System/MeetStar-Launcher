import { expect, it, vi } from 'vitest'
import { WorkshopCache } from './workshopCache'

it('并发读取复用同一请求，刷新后旧响应不覆盖新结果', async () => {
  const cache = new WorkshopCache<string>(2)
  let finish!: (value: string) => void
  const load = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve
      }),
  )
  const first = cache.read('page', load)
  expect(cache.read('page', load)).toBe(first)
  cache.remove('page')
  await cache.read('page', async () => 'new')
  finish('old')
  expect(await first).toBe('old')
  expect(cache.read('page', load)).toBe('new')
  expect(load).toHaveBeenCalledTimes(1)
})

it('失败可重试，命中后仍按原写入时间过期', async () => {
  vi.useFakeTimers()
  try {
    const cache = new WorkshopCache<number>(2)
    await expect(
      cache.read('a', async () => {
        throw new Error('offline')
      }),
    ).rejects.toThrow('offline')
    const read = vi.fn(async () => 42)
    await cache.read('a', read)
    vi.advanceTimersByTime(299999)
    expect(cache.read('a', read)).toBe(42)
    vi.advanceTimersByTime(1)
    await cache.read('a', read)
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('按字节预算先淘汰最久未访问的预览图', async () => {
  const cache = new WorkshopCache<string>(6, (s) => s.length)
  const read = vi.fn(async () => 'abc')
  await cache.read('a', read)
  await cache.read('b', read)
  expect(cache.read('a', read)).toBe('abc')
  await cache.read('c', read)
  expect(cache.read('a', read)).toBe('abc')
  await cache.read('b', read)
  expect(read).toHaveBeenCalledTimes(4)
})
