import type { GlobalThemeOverrides } from 'naive-ui'

/**
 * naive-ui 主题桥。
 *
 * naive 在 JS 里用 seemly 解析颜色并派生 hover/pressed 变体，
 * 不认 var() 和 color-mix()——传 CSS 变量会直接抛
 * "[seemly/rgba]: Invalid color value" 并让部分组件渲染失败。
 * 所以这里按明暗两档给具体色值，数值与 tokens.css 保持一致。
 */

export type ThemeMode = 'light' | 'dark'

/** 默认强调色沿用 tokens.css 的紫罗兰，深色档另有更亮的一套。 */
export const DEFAULT_ACCENT = 'default'

export interface AccentPreset {
  id: 'violet' | 'blue' | 'teal' | 'amber' | 'coral' | 'moss'
  /** 色板圆点显示的颜色 */
  value: string
  /** 写回设置的值；紫罗兰用 default 以跟随明暗两套内置色 */
  choice: string
}

/**
 * 设置页的预设色板。
 *
 * 这些是用户可选的数据值，不是样式：具体的派生色阶仍由 accentTokens 计算。
 */
export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'violet', value: '#8e8cd8', choice: DEFAULT_ACCENT },
  { id: 'blue', value: '#5b8def', choice: '#5b8def' },
  { id: 'teal', value: '#2f9e8f', choice: '#2f9e8f' },
  { id: 'amber', value: '#c98a2e', choice: '#c98a2e' },
  { id: 'coral', value: '#d9605a', choice: '#d9605a' },
  { id: 'moss', value: '#6f8f45', choice: '#6f8f45' },
]

export interface AccentTokens {
  accent: string
  accentHover: string
  accentPressed: string
  accentText: string
  accentSoft: string
  accentBorderHover: string
  accentSolid: string
  accentSolidHover: string
  accentSolidPressed: string
  accentInk: string
}

interface Palette {
  ink: string
  ink2: string
  ink3: string
  line: string
  lineStrong: string
  faceSunken: string
  faceHover: string
  popFill: string
  accent: string
  accentHover: string
  accentPressed: string
  accentText: string
  accentSoft: string
  accentBorderHover: string
  accentSolid: string
  accentSolidHover: string
  accentSolidPressed: string
  accentInk: string
  danger: string
  dangerHover: string
  dangerPressed: string
  success: string
  warning: string
  info: string
}

const LIGHT: Palette = {
  ink: '#121821',
  ink2: '#4d5764',
  ink3: '#78828f',
  line: 'rgba(16, 24, 34, 0.1)',
  lineStrong: 'rgba(16, 24, 34, 0.19)',
  faceSunken: 'rgba(16, 24, 34, 0.045)',
  faceHover: 'rgba(255, 255, 255, 0.82)',
  popFill: 'rgba(251, 252, 254, 0.9)',
  accent: '#8e8cd8',
  accentHover: '#9e9ce2',
  accentPressed: '#6f6cc0',
  accentText: '#514db3',
  accentSoft: 'rgba(142, 140, 216, 0.14)',
  accentBorderHover: 'rgba(142, 140, 216, 0.55)',
  accentSolid: '#8e8cd8',
  accentSolidHover: '#9e9ce2',
  accentSolidPressed: '#6f6cc0',
  accentInk: '#ffffff',
  danger: '#c33a2c',
  dangerHover: '#ca5245',
  dangerPressed: '#a43125',
  success: '#1f8f55',
  warning: '#b97a12',
  info: '#3c7fa8',
}

const DARK: Palette = {
  ink: '#e9edf4',
  ink2: '#9aa4b3',
  ink3: '#6c7684',
  line: 'rgba(255, 255, 255, 0.075)',
  lineStrong: 'rgba(255, 255, 255, 0.16)',
  faceSunken: 'rgba(0, 0, 0, 0.22)',
  faceHover: 'rgba(255, 255, 255, 0.095)',
  popFill: 'rgba(26, 32, 41, 0.9)',
  accent: '#a5a3e8',
  accentHover: '#b3b1f0',
  accentPressed: '#8a87d4',
  accentText: '#b9b7f2',
  accentSoft: 'rgba(165, 163, 232, 0.16)',
  accentBorderHover: 'rgba(165, 163, 232, 0.55)',
  accentSolid: '#8c8bc5',
  accentSolidHover: '#9593d1',
  accentSolidPressed: '#7c7aae',
  accentInk: '#ffffff',
  danger: '#e0574a',
  dangerHover: '#e46b60',
  dangerPressed: '#bc493e',
  success: '#4ec98a',
  warning: '#d19a4a',
  info: '#6aa3c8',
}

type Rgb = [number, number, number]

/** 默认强调色在当前明暗档下的实际色值，色板与自定义入口用它回显。 */
export function defaultAccentColor(mode: ThemeMode): string {
  return mode === 'dark' ? DARK.accent : LIGHT.accent
}

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]
const LIGHT_CANVAS = '#e3e7ee'
const DARK_CANVAS = '#0a0d12'

/** 界面强调色接受 `default` 或六位十六进制；其余值一律回落到默认。 */
export function normalizeAccent(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_ACCENT
  const normalized = value.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(normalized) ? normalized : DEFAULT_ACCENT
}

/**
 * 由用户选的主色派生整组强调色。
 *
 * 主色会当作文字色用在选中态上：浅色画布要压暗、深色画布要提亮，
 * 所以文字色单独算到 4.5:1。按钮底色另走 accentSolid，白字底至少 3:1；
 * 主色块上的字按底色明度选：中深色用白字，浅色转深墨。
 */
export function accentTokens(mode: ThemeMode, choice: string): AccentTokens | null {
  const normalized = normalizeAccent(choice)
  if (normalized === DEFAULT_ACCENT) return null

  const base = parseHex(normalized)
  if (!base) return null

  const canvas = parseHex(mode === 'dark' ? DARK_CANVAS : LIGHT_CANVAS)
  if (!canvas) return null

  const accent = mode === 'dark' ? mix(base, WHITE, 0.12) : base
  const accentText = ensureContrast(accent, canvas, 4.6, mode === 'dark' ? 'light' : 'dark')
  const accentHex = toHex(accent)
  const ink = readableInk(accentHex)
  const solid = solidAccent(accent, ink)
  const solidHex = toHex(solid)

  return {
    accent: accentHex,
    accentHover: toHex(mix(accent, WHITE, mode === 'dark' ? 0.1 : 0.09)),
    accentPressed: toHex(mix(accent, BLACK, mode === 'dark' ? 0.1 : 0.12)),
    accentText: toHex(accentText),
    accentSoft: `rgba(${accent.join(', ')}, ${mode === 'dark' ? 0.16 : 0.14})`,
    accentBorderHover: `rgba(${accent.join(', ')}, 0.55)`,
    accentSolid: solidHex,
    accentSolidHover: toHex(mix(solid, WHITE, mode === 'dark' ? 0.08 : 0.09)),
    accentSolidPressed: toHex(mix(solid, BLACK, 0.12)),
    accentInk: ink,
  }
}

/** 主按钮底色：白字时压到至少 3:1，浅色底保留原色给深墨字。 */
function solidAccent(accent: Rgb, ink: string): Rgb {
  if (ink !== '#ffffff') return accent
  let solid = accent
  for (let step = 0; step < 10 && contrastRgb(WHITE, solid) < 3; step += 1) {
    solid = mix(solid, BLACK, 0.07)
  }
  return solid
}

/**
 * 主色块上的字色：按底色明度分流，不按对比度取最大值。
 *
 * 紫罗兰、蓝色这类中深色底上白字更自然；浅黄、浅粉这类底色用白字会糊掉，
 * 自动转深墨。阈值按 sRGB 相对亮度取 0.5。
 */
export function readableInk(color: string): string {
  const rgb = parseHex(color)
  if (!rgb) return '#14113d'
  return luminance(rgb) <= 0.5 ? '#ffffff' : '#14113d'
}

/** 供测试与对比度校验使用；无法解析的输入返回 1。 */
export function contrastRatio(foreground: string, background: string): number {
  const first = parseHex(foreground)
  const second = parseHex(background)
  if (!first || !second) return 1
  return contrastRgb(first, second)
}

export function createThemeOverrides(
  mode: ThemeMode,
  accent: string = DEFAULT_ACCENT,
): GlobalThemeOverrides {
  const base = mode === 'dark' ? DARK : LIGHT
  const tokens = accentTokens(mode, accent)
  const p: Palette = tokens
    ? {
        ...base,
        accent: tokens.accent,
        accentHover: tokens.accentHover,
        accentPressed: tokens.accentPressed,
        accentText: tokens.accentText,
        accentSoft: tokens.accentSoft,
        accentBorderHover: tokens.accentBorderHover,
        accentSolid: tokens.accentSolid,
        accentSolidHover: tokens.accentSolidHover,
        accentSolidPressed: tokens.accentSolidPressed,
        accentInk: tokens.accentInk,
      }
    : base

  return {
    common: {
      fontFamily: 'var(--font-ui)',
      fontSize: '13px',
      fontSizeMedium: '13px',
      fontSizeSmall: '12px',
      borderRadius: '8px',
      borderRadiusSmall: '6px',

      primaryColor: p.accentSolid,
      primaryColorHover: p.accentSolidHover,
      primaryColorPressed: p.accentSolidPressed,
      primaryColorSuppl: p.accentSolid,
      errorColor: p.danger,
      errorColorHover: p.dangerHover,
      errorColorPressed: p.dangerPressed,
      errorColorSuppl: p.danger,
      warningColor: p.warning,
      warningColorHover: p.warning,
      warningColorPressed: p.warning,
      warningColorSuppl: p.warning,
      successColor: p.success,
      successColorHover: p.success,
      successColorPressed: p.success,
      successColorSuppl: p.success,
      infoColor: p.info,
      infoColorHover: p.info,
      infoColorPressed: p.info,
      infoColorSuppl: p.info,

      textColorBase: p.ink,
      textColor1: p.ink,
      textColor2: p.ink2,
      textColor3: p.ink3,
      placeholderColor: p.ink3,
      placeholderColorDisabled: p.ink3,
      iconColor: p.ink2,
      iconColorHover: p.ink,
      iconColorPressed: p.ink,
      closeIconColor: p.ink2,
      closeIconColorHover: p.ink,
      closeIconColorPressed: p.ink,

      dividerColor: p.line,
      borderColor: p.lineStrong,
      bodyColor: 'transparent',
      cardColor: 'transparent',
      modalColor: p.popFill,
      popoverColor: p.popFill,
      tableColor: 'transparent',
      inputColor: p.faceSunken,
      inputColorDisabled: p.faceSunken,
      actionColor: 'transparent',
      hoverColor: p.faceHover,
      clearColor: 'transparent',
      scrollbarColor: p.lineStrong,
      scrollbarColorHover: p.ink3,
    },
    Button: {
      // 主按钮用加深后的实色底配白字；浅色底的深墨字由 accentInk 决定
      textColorPrimary: p.accentInk,
      textColorPrimaryHover: p.accentInk,
      textColorPrimaryPressed: p.accentInk,
      textColorPrimaryFocus: p.accentInk,
      textColorDisabled: p.ink3,
      borderDisabled: `1px solid ${p.line}`,
      colorDisabled: p.faceSunken,
      weight: '600',
    },
    Input: {
      color: p.faceSunken,
      colorFocus: p.faceSunken,
      colorDisabled: p.faceSunken,
      border: `1px solid ${p.lineStrong}`,
      borderHover: `1px solid ${p.accentBorderHover}`,
      borderFocus: `1px solid ${p.accent}`,
      boxShadowFocus: p.accentSoft,
      caretColor: p.accentText,
    },
    Switch: {
      railColor: p.lineStrong,
      railColorActive: p.accent,
      loadingColor: p.accent,
      boxShadowFocus: p.accentSoft,
    },
    Tabs: {
      tabFontWeightActive: '600',
      tabTextColorActiveColor: p.accentText,
      tabTextColorHoverColor: p.ink,
      barColor: p.accent,
    },
    Tag: {
      colorPrimary: p.accentSoft,
      textColorPrimary: p.accentText,
      borderPrimary: `1px solid ${p.accent}`,
    },
    Form: {
      labelTextColor: p.ink2,
      labelFontSizeTop: '12px',
      blankHeight: '0px',
    },
    Modal: {
      color: p.popFill,
      textColor: p.ink,
    },
    Spin: {
      color: p.accentText,
    },
  }
}

function parseHex(value: string): Rgb | null {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return null
  const int = Number.parseInt(match[1], 16)
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255]
}

function toHex(rgb: Rgb): string {
  const part = (value: number) => value.toString(16).padStart(2, '0')
  return `#${part(rgb[0])}${part(rgb[1])}${part(rgb[2])}`
}

function mix(from: Rgb, to: Rgb, ratio: number): Rgb {
  const t = Math.min(1, Math.max(0, ratio))
  return [
    Math.round(from[0] + (to[0] - from[0]) * t),
    Math.round(from[1] + (to[1] - from[1]) * t),
    Math.round(from[2] + (to[2] - from[2]) * t),
  ]
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrastRgb(first: Rgb, second: Rgb): number {
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

function ensureContrast(from: Rgb, against: Rgb, target: number, toward: 'light' | 'dark'): Rgb {
  const goal = toward === 'light' ? WHITE : BLACK
  let result = from
  for (let step = 0; step < 24 && contrastRgb(result, against) < target; step += 1) {
    result = mix(result, goal, 0.07)
  }
  return result
}
