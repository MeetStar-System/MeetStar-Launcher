/** 展示层的格式化：路径拆分与相对时间，供侧栏、详情页共用 */

import { currentLocale, translate } from './i18n'

/**
 * 模块级的取词入口：这些函数在组件渲染循环之外被调用，拿不到 React
 * context。走当前语言直查语言包，语言切换后下一次调用就跟着变。
 * 语言包的复数形态用 {count} 占位替换（文案表里已带 count）。
 */
function t(key: string, named?: Record<string, unknown>): string {
  const raw = translate(currentLocale(), key)
  if (!named) return raw
  return raw.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in named ? String(named[name]) : whole,
  )
}

export function relativeTime(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60000)
  if (minutes < 1) return t('format.justNow')
  if (minutes < 60) return t('format.minutesAgo', { count: minutes })
  const hours = Math.round(minutes / 60)
  if (hours < 24) return t('format.hoursAgo', { count: hours })
  const days = Math.round(hours / 24)
  if (days === 1) return t('format.yesterday')
  if (days < 30) return t('format.daysAgo', { count: days })
  return new Date(at).toLocaleDateString(currentLocale())
}

/** 「2026/11/28 14:32」这种完整时刻，用于启动记录 */
export function absoluteTime(at: number): string {
  return new Date(at).toLocaleString(currentLocale(), {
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
