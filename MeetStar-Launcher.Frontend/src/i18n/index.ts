import { createI18n } from 'vue-i18n'
import zhCN from './locales/zh-CN'
import enUS from './locales/en-US'

/**
 * 界面语言。
 *
 * 文案全部走 key（`sidebar.home` 这种），中文与英文各自一份语言包；
 * 源码里不再出现面向用户的中文字面量，注释保持中文。
 *
 * 语言存在 localStorage，默认按 navigator.language 判一次：系统是中文就中文，
 * 其余一律英文——英文是兜底语言，缺翻译时 vue-i18n 会回落到它。
 */
export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const
export type AppLocale = (typeof SUPPORTED_LOCALES)[number]

const STORAGE_KEY = 'meetstar.locale'

export function isAppLocale(value: unknown): value is AppLocale {
  return value === 'zh-CN' || value === 'en-US'
}

export function detectLocale(): AppLocale {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (isAppLocale(saved)) return saved
  return navigator.language.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'
}

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(),
  // 英文兜底：任一语言包缺键时不会把 key 原样糊到界面上
  fallbackLocale: 'en-US',
  messages: { 'zh-CN': zhCN, 'en-US': enUS },
})

/** 切换界面语言：同时更新 i18n、<html lang> 与记忆项 */
export function setLocale(locale: AppLocale): void {
  i18n.global.locale.value = locale
  localStorage.setItem(STORAGE_KEY, locale)
  document.documentElement.lang = locale
}

/** 当前语言（响应式），组件之外的调用方用得上 */
export function currentLocale(): AppLocale {
  return i18n.global.locale.value as AppLocale
}

document.documentElement.lang = currentLocale()
