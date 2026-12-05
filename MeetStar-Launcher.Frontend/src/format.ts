/** 展示层的格式化：路径拆分与相对时间，供侧栏、详情页共用 */

import { i18n } from './i18n'

/**
 * 模块级的取词入口：这些函数在模板之外被调用，拿不到组件里的 useI18n。
 * 走全局 composer，语言切换后下一次调用就跟着变。
 */
function translate(key: string, named?: Record<string, unknown>, plural?: number): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = i18n.global.t as any
  return plural === undefined ? t(key, named ?? {}) : t(key, named ?? {}, plural)
}

export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60000)
  if (minutes < 1) return translate('format.justNow')
  if (minutes < 60) return translate('format.minutesAgo', { count: minutes }, minutes)
  const hours = Math.round(minutes / 60)
  if (hours < 24) return translate('format.hoursAgo', { count: hours }, hours)
  const days = Math.round(hours / 24)
  if (days === 1) return translate('format.yesterday')
  if (days < 30) return translate('format.daysAgo', { count: days }, days)
  return new Date(at).toLocaleDateString(i18n.global.locale.value)
}

/** 「2026/11/28 14:32」这种完整时刻，用于启动记录 */
export function absoluteTime(at: number): string {
  return new Date(at).toLocaleString(i18n.global.locale.value, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}

/** 可执行文件名：完整路径必然被截断，列表里只放文件名 */
export function fileName(path: string): string {
  const segments = path.split(/[\\/]/).filter(Boolean)
  return segments.at(-1) ?? path
}

/** 可执行文件所在目录，用于「工作目录默认为此」的展示 */
export function parentDir(path: string): string {
  const segments = path.split(/[\\/]/).filter(Boolean)
  if (segments.length < 2) return ''
  const root = /^[A-Za-z]:/.test(path) ? `${segments[0]}\\` : '/'
  return root + segments.slice(1, -1).join('\\')
}
