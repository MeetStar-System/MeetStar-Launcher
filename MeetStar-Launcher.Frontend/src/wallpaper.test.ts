import { describe, expect, it } from 'vitest'
import { DEFAULT_BACKGROUND, normalizeBackground } from './wallpaper'

describe('normalizeBackground', () => {
  it('透明档缺少底色浓度时默认使用 60%，保留已保存的 50%', () => {
    expect(normalizeBackground({ kind: 'none' }).opacity).toBe(60)
    expect(normalizeBackground({ kind: 'none', opacity: 50 }).opacity).toBe(50)
  })

  it('透明档保留再次启用壁纸时使用的调节值', () => {
    expect(normalizeBackground({ kind: 'none', opacity: 60, dim: 55, blur: 8 })).toEqual({
      kind: 'none',
      opacity: 60,
      showGameArtworkInTransparent: false,
      showGameArtworkInGrid: false,
      dim: 55,
      blur: 8,
    })
  })

  it('returns defaults for missing or malformed input', () => {
    expect(normalizeBackground(null)).toEqual(DEFAULT_BACKGROUND)
    expect(normalizeBackground('image')).toEqual(DEFAULT_BACKGROUND)
  })

  it('keeps a valid image configuration', () => {
    expect(normalizeBackground({ kind: 'image', opacity: 40, dim: 55, blur: 8 })).toEqual({
      kind: 'image',
      opacity: 40,
      showGameArtworkInTransparent: false,
      showGameArtworkInGrid: false,
      dim: 55,
      blur: 8,
    })
  })

  it('clamps and rounds the numeric fields', () => {
    expect(normalizeBackground({ kind: 'image', opacity: 140, dim: 120, blur: -4 })).toEqual({
      kind: 'image',
      opacity: 100,
      showGameArtworkInTransparent: false,
      showGameArtworkInGrid: false,
      dim: 80,
      blur: 0,
    })
    expect(normalizeBackground({ kind: 'grid', opacity: 12.6, dim: 12.6, blur: 9.4 })).toEqual({
      kind: 'grid',
      opacity: 13,
      showGameArtworkInTransparent: false,
      showGameArtworkInGrid: false,
      dim: 13,
      blur: 9,
    })
  })

  it('falls back to the grid for unknown kinds and non-numeric fields', () => {
    expect(
      normalizeBackground({ kind: 'video', opacity: '50', dim: '35', blur: Number.NaN }),
    ).toEqual(DEFAULT_BACKGROUND)
  })

  it('仅在明确启用时保留透明档游戏背景开关', () => {
    expect(
      normalizeBackground({ showGameArtworkInTransparent: true }).showGameArtworkInTransparent,
    ).toBe(true)
    expect(
      normalizeBackground({ showGameArtworkInTransparent: 'true' }).showGameArtworkInTransparent,
    ).toBe(false)
  })

  it('仅在明确启用时保留「无」档游戏背景开关', () => {
    expect(normalizeBackground({ showGameArtworkInGrid: true }).showGameArtworkInGrid).toBe(true)
    expect(normalizeBackground({ showGameArtworkInGrid: 'on' }).showGameArtworkInGrid).toBe(false)
    expect(normalizeBackground({}).showGameArtworkInGrid).toBe(false)
  })
})
