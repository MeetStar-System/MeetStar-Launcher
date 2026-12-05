import { describe, expect, it } from 'vitest'
import { DEFAULT_BACKGROUND, normalizeBackground } from './wallpaper'

describe('normalizeBackground', () => {
  it('returns defaults for missing or malformed input', () => {
    expect(normalizeBackground(null)).toEqual(DEFAULT_BACKGROUND)
    expect(normalizeBackground('image')).toEqual(DEFAULT_BACKGROUND)
  })

  it('keeps a valid image configuration', () => {
    expect(normalizeBackground({ kind: 'image', dim: 55, blur: 8 })).toEqual({
      kind: 'image',
      dim: 55,
      blur: 8,
    })
  })

  it('clamps and rounds the numeric fields', () => {
    expect(normalizeBackground({ kind: 'image', dim: 120, blur: -4 })).toEqual({
      kind: 'image',
      dim: 80,
      blur: 0,
    })
    expect(normalizeBackground({ kind: 'grid', dim: 12.6, blur: 9.4 })).toEqual({
      kind: 'grid',
      dim: 13,
      blur: 9,
    })
  })

  it('falls back to the grid for unknown kinds and non-numeric fields', () => {
    expect(normalizeBackground({ kind: 'video', dim: '35', blur: Number.NaN })).toEqual(
      DEFAULT_BACKGROUND,
    )
  })
})
