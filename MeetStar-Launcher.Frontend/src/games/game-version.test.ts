import { beforeEach, describe, expect, it, vi } from 'vitest'

const { loadGameVersion } = vi.hoisted(() => ({ loadGameVersion: vi.fn() }))

vi.mock('../api/bridge', () => ({ loadGameVersion }))

import { clearGameVersionCache, requestGameVersion } from './game-version'

describe('requestGameVersion', () => {
  beforeEach(() => {
    clearGameVersionCache()
    loadGameVersion.mockReset()
  })

  it('caches by lowercase executable path', async () => {
    loadGameVersion.mockResolvedValue('1.20.1.0')

    await expect(requestGameVersion('C:\\Games\\a.exe')).resolves.toBe('1.20.1.0')
    await expect(requestGameVersion('c:\\games\\A.EXE')).resolves.toBe('1.20.1.0')

    expect(loadGameVersion).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failed read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    loadGameVersion.mockRejectedValueOnce(new Error('ipc down')).mockResolvedValueOnce('1.37.5.0')

    await expect(requestGameVersion('C:\\Games\\a.exe')).resolves.toBeNull()
    await expect(requestGameVersion('C:\\Games\\a.exe')).resolves.toBe('1.37.5.0')

    expect(loadGameVersion).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('keeps null results in the cache', async () => {
    loadGameVersion.mockResolvedValue(null)

    await expect(requestGameVersion('C:\\Games\\a.exe')).resolves.toBeNull()
    await expect(requestGameVersion('C:\\Games\\a.exe')).resolves.toBeNull()

    expect(loadGameVersion).toHaveBeenCalledTimes(1)
  })
})
