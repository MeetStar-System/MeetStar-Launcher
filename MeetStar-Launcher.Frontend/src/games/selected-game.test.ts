import { afterEach, describe, expect, it } from 'vitest'
import { readSelectedGame, writeSelectedGame } from './selected-game'

afterEach(() => {
  localStorage.clear()
})

describe('selected game storage', () => {
  it('round-trips a game name', () => {
    writeSelectedGame('Europa Universalis IV')
    expect(readSelectedGame()).toBe('Europa Universalis IV')
  })

  it('clears the remembered name', () => {
    writeSelectedGame('Hearts of Iron IV')
    writeSelectedGame(null)
    expect(readSelectedGame()).toBeNull()
  })

  it('treats blank and missing values as no selection', () => {
    localStorage.setItem('meetstar.selected', '   ')
    expect(readSelectedGame()).toBeNull()
  })
})
