import zhCN, { workshopTagLabels } from './locales/zh-CN'
import enUS from './locales/en-US'

/**
 * 界面语言。
 *
 * 文案全部走 key（`sidebar.home` 这种），中文与英文各自一份语言包；
 * 源码里不再出现面向用户的中文/英文字面量。
 *
 * 语言存在 localStorage，默认按 navigator.language 判一次：
 * 系统是中文就中文，其余一律英文——英文是兜底语言，缺翻
 * 译时直接回落英文包。
 */
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const
export type AppLocale = (typeof SUPPORTED_LOCALES)[number]

const STORAGE_KEY = 'meetstar.locale'

type MessageTree = Record<string, unknown>

const messages: Record<AppLocale, MessageTree> = {
  'zh-CN': zhCN as unknown as MessageTree,
  'en-US': enUS as unknown as MessageTree,
}

export function isAppLocale(value: unknown): value is AppLocale {
  return value === 'zh-CN' || value === 'en-US'
}

export function detectLocale(): AppLocale {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (isAppLocale(saved)) return saved
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
}

/** 按 `a.b.c` 点路径查语言包；任一层缺失时回落英文包，英文包也没有就显示 key 原样 */
function lookup(locale: AppLocale, key: string): string {
  let node: unknown = messages[locale]
  for (const part of key.split('.')) {
    if (node && typeof node === 'object' && part in (node as MessageTree)) {
      node = (node as MessageTree)[part]
    } else {
      return ''
    }
  }
  return typeof node === 'string' ? node : ''
}

export function translate(locale: AppLocale, key: string): string {
  return lookup(locale, key) || lookup('en-US', key) || key
}

/** 翻译工坊标签的显示名称。未收录的标签使用 Steam 原文。 */
export function workshopTagLabel(locale: AppLocale, tag: string): string {
  const key = tag.trim().toLowerCase()
  return locale === 'zh-CN' && Object.hasOwn(workshopTagLabels, key) ? workshopTagLabels[key] : tag
}

/** 切换界面语言：更新记忆项、localStorage 与 <html lang>，组件经 useLocale 订阅 */
export function persistLocale(locale: AppLocale): void {
  localStorage.setItem(STORAGE_KEY, locale)
  document.documentElement.lang = locale
}

export function currentLocale(): AppLocale {
  const saved = localStorage.getItem(STORAGE_KEY)
  return isAppLocale(saved) ? saved : detectLocale()
}
