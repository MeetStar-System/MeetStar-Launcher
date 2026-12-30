import { expect, it } from 'vitest'
import { toContentLocale } from './content-locale'

it('中文界面归并到中文内容', () => {
  expect(toContentLocale('zh-CN')).toBe('zh')
  expect(toContentLocale('zh-TW')).toBe('zh')
  expect(toContentLocale('ZH')).toBe('zh')
})

it('英文与非中文界面归并到英文内容', () => {
  expect(toContentLocale('en-US')).toBe('en')
  expect(toContentLocale('de-DE')).toBe('en')
  expect(toContentLocale('ja-JP')).toBe('en')
})
