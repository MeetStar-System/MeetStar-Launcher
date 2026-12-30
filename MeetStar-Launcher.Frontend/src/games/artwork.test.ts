import { beforeEach, describe, expect, it, vi } from 'vitest'

const { loadArtwork } = vi.hoisted(() => ({ loadArtwork: vi.fn() }))

vi.mock('../api/bridge', () => ({ loadArtwork }))

import { clearArtworkCache, requestArtwork } from './artwork'

describe('requestArtwork', () => {
  beforeEach(() => {
    clearArtworkCache()
    loadArtwork.mockReset()
  })

  it('caches by lowercase path and locale', async () => {
    loadArtwork.mockResolvedValue('data:image/jpeg;base64,aa')

    await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBe(
      'data:image/jpeg;base64,aa',
    )
    await expect(requestArtwork('c:\\games\\A.EXE', 'zh-CN')).resolves.toBe(
      'data:image/jpeg;base64,aa',
    )

    expect(loadArtwork).toHaveBeenCalledTimes(1)
  })

  it('merges concurrent requests for the same game', async () => {
    let resolveLoad: (value: string | null) => void = () => {}
    loadArtwork.mockReturnValue(
      new Promise<string | null>((resolve) => {
        resolveLoad = resolve
      }),
    )

    const first = requestArtwork('C:\\Games\\a.exe', 'en-US')
    const second = requestArtwork('C:\\Games\\a.exe', 'en-US')
    resolveLoad('data:image/jpeg;base64,bb')

    await expect(first).resolves.toBe('data:image/jpeg;base64,bb')
    await expect(second).resolves.toBe('data:image/jpeg;base64,bb')
    expect(loadArtwork).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failed read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    loadArtwork
      .mockRejectedValueOnce(new Error('ipc down'))
      .mockResolvedValueOnce('data:image/jpeg;base64,cc')

    await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBeNull()
    await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBe(
      'data:image/jpeg;base64,cc',
    )

    expect(loadArtwork).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('keeps null results in the cache', async () => {
    loadArtwork.mockResolvedValue(null)

    await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBeNull()
    await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBeNull()

    expect(loadArtwork).toHaveBeenCalledTimes(1)
  })

  it('expires null results so Steam backfilled artwork is picked up', async () => {
    vi.useFakeTimers()
    try {
      loadArtwork.mockResolvedValue(null)

      await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBeNull()
      expect(loadArtwork).toHaveBeenCalledTimes(1)

      // 60 秒内的未命中走缓存
      vi.advanceTimersByTime(59_000)
      await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBeNull()
      expect(loadArtwork).toHaveBeenCalledTimes(1)

      // 过期后重新请求，拿到 Steam 补下的图
      vi.advanceTimersByTime(1_000)
      loadArtwork.mockResolvedValue('data:image/jpeg;base64,dd')
      await expect(requestArtwork('C:\\Games\\a.exe', 'zh-CN')).resolves.toBe(
        'data:image/jpeg;base64,dd',
      )
      expect(loadArtwork).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
