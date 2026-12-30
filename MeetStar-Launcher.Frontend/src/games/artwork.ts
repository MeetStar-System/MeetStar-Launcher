import { loadArtwork } from '../api/bridge'

/** 取出标题图的可见区域。空白图片返回 null，由游戏页使用文字标题。 */
export function measureLogo(image: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  const scale = 256 / Math.max(image.naturalWidth, image.naturalHeight)
  const width = (canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)))
  const height = (canvas.height = Math.max(1, Math.round(image.naturalHeight * scale)))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(image, 0, 0, width, height)
  const pixels = context.getImageData(0, 0, width, height).data
  let left = width
  let top = height
  let right = 0
  let bottom = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] === 0) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x + 1)
      bottom = Math.max(bottom, y + 1)
    }
  }
  if (left >= right || top >= bottom) return null
  return { width, height, left, top, visibleWidth: right - left, visibleHeight: bottom - top }
}

/**
 * 首页游戏背景图缓存。限制对象地址数量，
 * 避免来回切换游戏时无限增长；同一路径与语言的并发请求合并成一次 IPC。
 * 未命中只短缓存：Steam 运行中会按需补下素材，null 长存会让本次会话一直缺图。
 */
const MAX_CACHE_ENTRIES = 24
const NULL_TTL_MS = 60_000

interface ArtworkCacheEntry {
  url: string | null
  at: number
}

const cache = new Map<string, ArtworkCacheEntry>()
const pending = new Map<string, Promise<string | null>>()

function cacheKey(executablePath: string, locale: string): string {
  return `${executablePath.toLowerCase()}|${locale}`
}

function remember(key: string, url: string | null): void {
  if (!cache.has(key) && cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) {
      const entry = cache.get(oldest)
      if (entry?.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url)
      cache.delete(oldest)
    }
  }
  cache.set(key, { url, at: Date.now() })
}

export function requestArtwork(executablePath: string, locale: string): Promise<string | null> {
  const key = cacheKey(executablePath, locale)
  const cached = cache.get(key)
  if (cached) {
    const expired = cached.url === null && Date.now() - cached.at >= NULL_TTL_MS
    if (!expired) return Promise.resolve(cached.url)
    cache.delete(key)
  }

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
  for (const entry of cache.values()) {
    if (entry.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url)
  }
  cache.clear()
  pending.clear()
}
