import { describe, expect, it } from 'vitest'
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  accentTokens,
  contrastRatio,
  createThemeOverrides,
  defaultAccentColor,
  normalizeAccent,
  readableInk,
} from './theme'

const PRESETS = ACCENT_PRESETS.map((preset) => preset.value)
const CANVAS = { light: '#e3e7ee', dark: '#0a0d12' } as const

describe('normalizeAccent', () => {
  it('accepts six-digit hex and normalizes case and whitespace', () => {
    expect(normalizeAccent(' #5B8DEF ')).toBe('#5b8def')
  })

  it('falls back to default for anything else', () => {
    expect(normalizeAccent('default')).toBe(DEFAULT_ACCENT)
    expect(normalizeAccent('#abc')).toBe(DEFAULT_ACCENT)
    expect(normalizeAccent('#gggggg')).toBe(DEFAULT_ACCENT)
    expect(normalizeAccent(null)).toBe(DEFAULT_ACCENT)
    expect(normalizeAccent(42)).toBe(DEFAULT_ACCENT)
  })
})

describe('defaultAccentColor', () => {
  it('reports the built-in violet for each mode', () => {
    expect(defaultAccentColor('light')).toBe('#8e8cd8')
    expect(defaultAccentColor('dark')).toBe('#a5a3e8')
  })
})

describe('accentTokens', () => {
  it('returns null for the default palette and invalid colors', () => {
    expect(accentTokens('light', 'default')).toBeNull()
    expect(accentTokens('dark', 'not-a-color')).toBeNull()
  })

  it.each(['light', 'dark'] as const)('keeps text readable in %s mode', (mode) => {
    for (const preset of PRESETS) {
      const tokens = accentTokens(mode, preset)
      if (!tokens) throw new Error(`accentTokens returned null for ${preset}`)

      expect(contrastRatio(tokens.accentText, CANVAS[mode])).toBeGreaterThanOrEqual(4.5)
      expect(tokens.accentInk).toBe(readableInk(tokens.accent))
      if (tokens.accentInk === '#ffffff') {
        expect(contrastRatio('#ffffff', tokens.accentSolid)).toBeGreaterThanOrEqual(3)
      }
    }
  })
})

describe('readableInk', () => {
  it('uses white on mid and dark fills, deep ink on light fills', () => {
    expect(readableInk('#000000')).toBe('#ffffff')
    expect(readableInk('#8e8cd8')).toBe('#ffffff')
    expect(readableInk('#a5a3e8')).toBe('#ffffff')
    expect(readableInk('#ffe08a')).toBe('#14113d')
    expect(readableInk('#ffffff')).toBe('#14113d')
  })
})

describe('createThemeOverrides', () => {
  it('applies a custom accent to naive colors', () => {
    const overrides = createThemeOverrides('light', '#5b8def')
    expect(overrides.common?.primaryColor).toBe('#5b8def')
    expect(overrides.Button?.textColorPrimary).toBe(readableInk('#5b8def'))
  })

  it('keeps the token palette for the default accent', () => {
    const light = createThemeOverrides('light')
    expect(light.common?.primaryColor).toBe('#8e8cd8')
    expect(light.Button?.textColorPrimary).toBe('#ffffff')

    const dark = createThemeOverrides('dark')
    expect(dark.common?.primaryColor).toBe('#8c8bc5')
    expect(dark.Button?.textColorPrimary).toBe('#ffffff')
  })
})
