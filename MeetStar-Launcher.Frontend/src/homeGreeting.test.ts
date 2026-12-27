import { expect, test } from 'vitest'
import { greetingPeriod } from './homeGreeting'

test('本地时间跨过整点时切换问候，午夜重新开始', () => {
  expect(Array.from({ length: 24 }, (_, hour) => greetingPeriod(hour))).toEqual([
    ...Array(5).fill('dawn'),
    ...Array(4).fill('earlyMorning'),
    'morning',
    'morning',
    'noon',
    'noon',
    ...Array(4).fill('afternoon'),
    'dusk',
    'dusk',
    ...Array(4).fill('evening'),
    'lateNight',
  ])
})
