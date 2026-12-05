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
  /** 模板里的取词入口：t('sidebar.home') */
  t: (key: string) => string
  setLocale: (locale: AppLocale) => void
}

const LocaleContext = createContext<LocaleContextValue | null>(null)

/** 初始语言在模块加载时判一次；首帧渲染与 localStorage 已一致 */
const initialLocale = currentLocale()

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>(initialLocale)

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next)
    persistLocale(next)
  }, [])

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      t: (key: string) => translate(locale, key),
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
