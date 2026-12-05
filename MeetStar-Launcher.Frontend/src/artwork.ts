import { loadArtwork } from './api/bridge'

/**
 * 首页游戏背景图缓存。data URL 单张约 200–300 KB，只保留最近用到的几款，
 * 避免来回切换游戏时无限增长；同一路径与语言的并发请求合并成一次 IPC。
 */
const MAX_CACHE_ENTRIES = 24
const cache = new Map<string, string | null>()
const pending = new Map<string, Promise<string | null>>()

function cacheKey(executablePath: string, locale: string): string {
  return `${executablePath.toLowerCase()}|${locale}`
}

function remember(key: string, dataUrl: string | null): void {
  if (!cache.has(key) && cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, dataUrl)
}

export function requestArtwork(executablePath: string, locale: string): Promise<string | null> {
  const key = cacheKey(executablePath, locale)
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null)

  const existing = pending.get(key)
  if (existing) return existing

  const task = loadArtwork(executablePath, locale)
    .then((dataUrl) => {
      remember(key, dataUrl)
      return dataUrl
    })
    .catch((error: unknown) => {
      // 背景图是装饰性资源，读取失败只回退封面，不打断选中与启动
      console.warn('读取游戏背景图失败', error)
      return null
    })
    .finally(() => {
      pending.delete(key)
    })

  pending.set(key, task)
  return task
}

export function clearArtworkCache(): void {
  cache.clear()
  pending.clear()
}
