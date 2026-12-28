/** 应用内背景设置。透明档透出窗口下方，图片档使用本机壁纸。 */
export interface BackgroundSettings {
  kind: 'none' | 'grid' | 'image'
  /** 透明档的画布底色或游戏背景图层浓度（0–100）。 */
  opacity: number
  /** 透明档的游戏页可用这层图片代替画布底色。 */
  showGameArtworkInTransparent: boolean
  /** 「无」档的游戏页显示游戏背景图。 */
  showGameArtworkInGrid: boolean
  /** 画布色遮罩的不透明度（0–80），保证图片上的文字仍可读 */
  dim: number
  /** 在材质预设上追加的图片模糊半径（0–24px）。 */
  blur: number
}

export const DEFAULT_BACKGROUND: BackgroundSettings = {
  kind: 'grid',
  opacity: 60,
  showGameArtworkInTransparent: false,
  showGameArtworkInGrid: false,
  dim: 35,
  blur: 0,
}

export const BACKGROUND_KEY = 'meetstar.background'
export const MAX_WALLPAPER_BYTES = 20 * 1024 * 1024

const DB_NAME = 'meetstar-appearance'
const DB_VERSION = 1
const STORE = 'wallpapers'
const WALLPAPER_KEY = 'background'

/** 只接受合法范围，损坏或缺失的字段回落到默认值。 */
export function normalizeBackground(value: unknown): BackgroundSettings {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_BACKGROUND }
  const source = value as Record<string, unknown>
  return {
    kind: source.kind === 'image' || source.kind === 'none' ? source.kind : 'grid',
    opacity: clamp(source.opacity, 0, 100, DEFAULT_BACKGROUND.opacity),
    showGameArtworkInTransparent: source.showGameArtworkInTransparent === true,
    showGameArtworkInGrid: source.showGameArtworkInGrid === true,
    dim: clamp(source.dim, 0, 80, DEFAULT_BACKGROUND.dim),
    blur: clamp(source.blur, 0, 24, DEFAULT_BACKGROUND.blur),
  }
}

export function readBackground(): BackgroundSettings {
  try {
    const raw = localStorage.getItem(BACKGROUND_KEY)
    if (raw) return normalizeBackground(JSON.parse(raw))
  } catch {
    // 记录损坏时按默认纯色背景启动
  }
  return { ...DEFAULT_BACKGROUND }
}

export function writeBackground(value: unknown): BackgroundSettings {
  const background = normalizeBackground(value)
  try {
    localStorage.setItem(BACKGROUND_KEY, JSON.stringify(background))
  } catch {
    // 存不下只影响下次启动
  }
  return background
}

export async function saveWallpaper(blob: Blob): Promise<void> {
  await runRequest('readwrite', (store) => store.put(blob, WALLPAPER_KEY))
}

export async function loadWallpaper(): Promise<Blob | null> {
  const value = await runRequest<unknown>('readonly', (store) => store.get(WALLPAPER_KEY))
  return value instanceof Blob ? value : null
}

export async function clearWallpaper(): Promise<void> {
  await runRequest('readwrite', (store) => store.delete(WALLPAPER_KEY))
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

/**
 * 图片可能到几 MB，localStorage 装不下，改用 IndexedDB 存 Blob；
 * 设置本身仍走 localStorage，读取时不需要异步等数据库。
 */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    let blocked = false
    request.onblocked = () => {
      blocked = true
      reject(new Error('Wallpaper database upgrade is blocked'))
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    request.onsuccess = () => {
      if (blocked) request.result.close()
      else resolve(request.result)
    }
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'))
  })
}

async function runRequest<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      const request = run(transaction.objectStore(STORE))
      let result: T | undefined
      let settled = false

      request.onsuccess = () => {
        result = request.result
      }
      request.onerror = () => {
        settled = true
        reject(request.error ?? new Error('IndexedDB request failed'))
      }
      transaction.oncomplete = () => {
        if (!settled) resolve(result as T)
      }
      transaction.onabort = () => {
        if (settled) return
        settled = true
        reject(transaction.error ?? new Error('IndexedDB transaction aborted'))
      }
    })
  } finally {
    db.close()
  }
}
