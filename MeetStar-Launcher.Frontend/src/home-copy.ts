/**
 * 首页中央的标题与副标题。留空表示使用语言包里的默认文案，
 * 这样切换语言时默认文案仍会跟着变。
 */
export const HOME_TITLE_KEY = 'meetstar.home.title'
export const HOME_TAGLINE_KEY = 'meetstar.home.tagline'
export const HOME_TITLE_MAX = 36
export const HOME_TAGLINE_MAX = 64

export type HomeCopy = {
  title: string
  tagline: string
}

export const EMPTY_HOME_COPY: HomeCopy = { title: '', tagline: '' }

function normalizeLine(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

export function normalizeHomeCopy(value: unknown): HomeCopy {
  if (typeof value !== 'object' || value === null) return { ...EMPTY_HOME_COPY }
  const source = value as { title?: unknown; tagline?: unknown }
  return {
    title: normalizeLine(source.title, HOME_TITLE_MAX),
    tagline: normalizeLine(source.tagline, HOME_TAGLINE_MAX),
  }
}

export function readHomeCopy(): HomeCopy {
  try {
    const title = localStorage.getItem(HOME_TITLE_KEY) ?? ''
    const tagline = localStorage.getItem(HOME_TAGLINE_KEY) ?? ''
    return normalizeHomeCopy({ title, tagline })
  } catch {
    return { ...EMPTY_HOME_COPY }
  }
}

export function writeHomeCopy(value: unknown): HomeCopy {
  const copy = normalizeHomeCopy(value)
  try {
    if (copy.title) localStorage.setItem(HOME_TITLE_KEY, copy.title)
    else localStorage.removeItem(HOME_TITLE_KEY)
    if (copy.tagline) localStorage.setItem(HOME_TAGLINE_KEY, copy.tagline)
    else localStorage.removeItem(HOME_TAGLINE_KEY)
  } catch {
    // 存储不可用时仍返回规范化后的值，当前页面立即生效
  }
  return copy
}

export function clearHomeCopy(): void {
  try {
    localStorage.removeItem(HOME_TITLE_KEY)
    localStorage.removeItem(HOME_TAGLINE_KEY)
  } catch {
    // 同上
  }
}
