import { expect, it } from 'vitest'
import { modDisplayName, modSearchText } from './modNames'

it('显示译名时区分本体、汉化和同名本地模组', () => {
  expect(modDisplayName('steam:2243912940', 'original', 'zh-CN')).toContain('汉化包')
  expect(modDisplayName('steam:2438003901', 'original', 'zh-CN')).not.toContain('汉化包')
  expect(modDisplayName('local:2243912940', 'original', 'zh-CN')).toBe('original')
  expect(modDisplayName('builtin:UnlockAll', 'UnlockAll', 'en-US')).toBe('Unlock All')
  expect(modDisplayName('builtin:UnlockAll', 'UnlockAll', 'zh-CN')).toBe('全部解锁')
  const search = modSearchText('steam:1121692237', 'Original Name')
  for (const token of ['original name', '巨型结构', 'gigastructural', '1121692237'])
    expect(search).toContain(token)
})
