import { expect, it } from 'vitest'
import { requiresStartupNotice, resolveReleaseChannel } from './releaseChannel'

it.each(['development', 'beta', 'preview', 'stable'] as const)(
  '识别 %s 构建并按渠道决定启动提示',
  (channel) => {
    expect(resolveReleaseChannel(channel, false)).toBe(channel)
    expect(requiresStartupNotice(channel)).toBe(channel !== 'stable')
  },
)

it('未指定渠道和本地开发服务使用开发标签，显式无效值报错', () => {
  expect(resolveReleaseChannel(undefined, false)).toBe('development')
  expect(resolveReleaseChannel('stable', true)).toBe('development')
  expect(() => resolveReleaseChannel('nightly', false)).toThrow('MSL_RELEASE_CHANNEL')
})
