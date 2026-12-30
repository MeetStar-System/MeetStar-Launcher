import { loadGameVersion } from '../api/bridge'

/**
 * 游戏版本缓存。版本来自安装目录的静态文件，选中同一游戏时不必反复走 IPC；
 * 失败不写缓存，下次选中还能重试。
 */
const cache = new Map<string, string | null>()
const pending = new Map<string, Promise<string | null>>()

function cacheKey(executablePath: string): string {
  return executablePath.toLowerCase()
}

export function requestGameVersion(executablePath: string): Promise<string | null> {
  const key = cacheKey(executablePath)
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null)

  const existing = pending.get(key)
  if (existing) return existing

  const task = loadGameVersion(executablePath)
    .then((version) => {
      cache.set(key, version)
      return version
    })
    .catch((error: unknown) => {
      // 版本只是首页的辅助信息，读取失败时隐藏版本行，不影响启动
      console.warn('读取游戏版本失败', error)
      return null
    })
    .finally(() => {
      pending.delete(key)
    })

  pending.set(key, task)
  return task
}

export function clearGameVersionCache(): void {
  cache.clear()
  pending.clear()
}
