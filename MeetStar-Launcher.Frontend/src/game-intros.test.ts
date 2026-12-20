import { expect, it } from 'vitest'
import { introFor } from './game-intros'

it('按 slug 命中清单里的介绍', () => {
  expect(introFor('Stellaris')).toBe(
    '从一艘科研船起步，勘测星系、接触异族、扩张疆土，在这片随机生成的星海里缔造属于你的银河帝国。',
  )
  expect(introFor('Hearts of Iron IV')).toContain('国策树一展开')
})

it('带版本后缀的 Steam 显示名按冒号前主标题回落', () => {
  expect(introFor('Hearts of Iron IV: Cadet Edition')).toBe(introFor('Hearts of Iron IV'))
})

it('清单外的游戏返回 null，调用方回落语言包默认文案', () => {
  expect(introFor('Not A Paradox Game')).toBeNull()
})
