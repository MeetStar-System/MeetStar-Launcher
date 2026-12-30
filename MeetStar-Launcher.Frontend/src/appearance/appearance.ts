import { DEFAULT_ACCENT, accentTokens, normalizeAccent, type ThemeMode } from './theme'

/** 用户选择的强调色：'default' 或 #rrggbb。 */
export const ACCENT_KEY = 'meetstar.accent'

/**
 * 首帧用的派生变量缓存。
 *
 * tokens.css 只有默认紫罗兰，用户自定义的色阶由 JS 算出来。缓存一份给
 * index.html 的内联脚本先套上，避免启动瞬间先闪一下默认色。
 */
export const ACCENT_VARS_KEY = 'meetstar.accent.vars'

const ACCENT_VARS = [
  '--accent',
  '--accent-text',
  '--accent-soft',
  '--accent-solid',
  '--accent-solid-hover',
  '--accent-solid-pressed',
  '--accent-ink',
] as const

export function readAccent(): string {
  try {
    return normalizeAccent(localStorage.getItem(ACCENT_KEY))
  } catch {
    return DEFAULT_ACCENT
  }
}

/** 写入并返回规范化后的值，调用方直接把它放进 ref 即可。 */
export function writeAccent(value: string): string {
  const accent = normalizeAccent(value)
  try {
    localStorage.setItem(ACCENT_KEY, accent)
  } catch {
    // 存不下只影响下次启动，当前切换仍生效
  }
  return accent
}

/**
 * 把强调色写到根元素。
 *
 * 默认色依赖 tokens.css 的明暗两套变量，所以先把内联变量清掉，让样式表接管；
 * 自定义色才覆盖，并同步缓存供下次首帧使用。
 */
export function applyAccent(mode: ThemeMode, choice: string): void {
  const root = document.documentElement
  for (const name of ACCENT_VARS) root.style.removeProperty(name)

  const tokens = accentTokens(mode, choice)
  if (!tokens) {
    try {
      localStorage.removeItem(ACCENT_VARS_KEY)
    } catch {
      // 清不掉缓存时下次首帧会短暂使用旧色，随后由这里重新覆盖
    }
    return
  }

  const vars: Record<string, string> = {
    '--accent': tokens.accent,
    '--accent-text': tokens.accentText,
    '--accent-soft': tokens.accentSoft,
    '--accent-solid': tokens.accentSolid,
    '--accent-solid-hover': tokens.accentSolidHover,
    '--accent-solid-pressed': tokens.accentSolidPressed,
    '--accent-ink': tokens.accentInk,
  }
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value)

  try {
    localStorage.setItem(ACCENT_VARS_KEY, JSON.stringify({ mode, vars }))
  } catch {
    // 缓存只影响首帧观感，写失败时等 JS 起来再套用
  }
}
