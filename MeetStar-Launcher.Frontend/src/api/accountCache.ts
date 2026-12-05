import type { AccountProfile, PlatformBinding, PlatformStatus, SteamGame } from './account'

/**
 * 账户数据的本地缓存。账户页打开时先渲染缓存、后按 TTL 决定是否回源，
 * 避免每次开页都对 Paradox 接口打一轮请求。
 */

export interface AccountCache {
  savedAt: number
  signedIn: boolean
  rememberedEmail: string | null
  profile: AccountProfile | null
  bindings: PlatformBinding[]
  newsletter: boolean | null
  platformStatuses: PlatformStatus[]
  steamGames: SteamGame[]
}

const KEY = 'meetstar.account.cache.v1'

/** 缓存有效期。窗口内开账户页完全不发网络请求。 */
export const ACCOUNT_CACHE_TTL = 10 * 60 * 1000

export function readAccountCache(): AccountCache | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return isAccountCache(parsed) ? parsed : null
  } catch {
    // 缓存损坏就当没有，走正常回源
    return null
  }
}

export function writeAccountCache(data: Omit<AccountCache, 'savedAt'>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...data, savedAt: Date.now() }))
  } catch {
    // 存不下只影响下次开页的速度，不影响当前会话
  }
}

export function clearAccountCache(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // 清不掉也无碍：过期后自然回源覆盖
  }
}

export function isAccountCacheStale(cache: AccountCache): boolean {
  return Date.now() - cache.savedAt > ACCOUNT_CACHE_TTL
}

function isAccountCache(value: unknown): value is AccountCache {
  if (typeof value !== 'object' || value === null) return false
  const data = value as Partial<AccountCache>
  return (
    typeof data.savedAt === 'number' &&
    data.savedAt > 0 &&
    typeof data.signedIn === 'boolean' &&
    Array.isArray(data.bindings) &&
    Array.isArray(data.platformStatuses) &&
    Array.isArray(data.steamGames)
  )
}
