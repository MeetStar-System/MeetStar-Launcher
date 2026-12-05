import { afterEach, describe, expect, it } from 'vitest'
import {
  HOME_TAGLINE_KEY,
  HOME_TAGLINE_MAX,
  HOME_TITLE_KEY,
  HOME_TITLE_MAX,
  clearHomeCopy,
  normalizeHomeCopy,
  readHomeCopy,
  writeHomeCopy,
} from './home-copy'

afterEach(() => {
  localStorage.clear()
})

describe('normalizeHomeCopy', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeHomeCopy({ title: '  My   Launcher ', tagline: '  a\n b  ' })).toEqual({
      title: 'My Launcher',
      tagline: 'a b',
    })
  })

  it('caps the title and tagline length', () => {
    const copy = normalizeHomeCopy({
      title: 'x'.repeat(HOME_TITLE_MAX + 8),
      tagline: 'y'.repeat(HOME_TAGLINE_MAX + 8),
    })
    expect(copy.title).toHaveLength(HOME_TITLE_MAX)
    expect(copy.tagline).toHaveLength(HOME_TAGLINE_MAX)
  })

  it('falls back to empty strings for invalid input', () => {
    expect(normalizeHomeCopy(null)).toEqual({ title: '', tagline: '' })
    expect(normalizeHomeCopy({ title: 42, tagline: [] })).toEqual({ title: '', tagline: '' })
  })
})

describe('home copy storage', () => {
  it('round-trips a custom copy', () => {
    writeHomeCopy({ title: 'My Launcher', tagline: 'Play more' })
    expect(readHomeCopy()).toEqual({ title: 'My Launcher', tagline: 'Play more' })
  })

  it('removes keys when the value is cleared', () => {
    writeHomeCopy({ title: 'My Launcher', tagline: '' })
    writeHomeCopy({ title: '', tagline: '' })
    expect(localStorage.getItem(HOME_TITLE_KEY)).toBeNull()
    expect(localStorage.getItem(HOME_TAGLINE_KEY)).toBeNull()
  })

  it('clears both keys', () => {
    writeHomeCopy({ title: 'My Launcher', tagline: 'Play more' })
    clearHomeCopy()
    expect(readHomeCopy()).toEqual({ title: '', tagline: '' })
  })
})
