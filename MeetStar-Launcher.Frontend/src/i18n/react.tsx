import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  currentLocale,
  detectLocale,
  persistLocale,
  translate,
  type AppLocale,
} from './index'

interface LocaleContextValue {
  locale: AppLocale
  /**
   * 模板里的取词入口：`t('sidebar.home')`，带变量时 `t('error.appNotFound', { name })`。
   *
   * 占位符是 `{name}` 形式，与 `format.ts` 的替换规则一致（同一个正则，
   * 不留第二套写法）。缺词条时 `translate` 回落英文包、再回落 key 本身，
   * 因此调用方不需要判断返回值是否为空。
   */
  t: (key: string, named?: Record<string, string | number>) => string
  setLocale: (locale: AppLocale) => void
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

/** 初始语言在模块加载时判一次；首帧渲染与 localStorage 已一致 */
const initialLocale = currentLocale()

/** 把 `{name}` 占位替换成实参；未提供的占位原样保留，便于发现漏传。 */
function interpolate(template: string, named?: Record<string, string | number>): string {
  if (!named) return template
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in named ? String(named[key]) : whole,
  )
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>(initialLocale)

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next)
    persistLocale(next)
  }, [])

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      t: (key: string, named?: Record<string, string | number>) =>
        interpolate(translate(locale, key), named),
      setLocale,
    }),
    [locale, setLocale],
  )

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

/** 组件内取词与语言切换的唯一入口 */
export function useLocale(): LocaleContextValue {
  const ctx = useContext(LocaleContext)
  if (!ctx) {
    throw new Error('useLocale 必须在 LocaleProvider 内使用')
  }
  return ctx
}

/** 仅用于模块级工具函数的当前语言读取（format.ts 的日期格式化） */
export { detectLocale }
