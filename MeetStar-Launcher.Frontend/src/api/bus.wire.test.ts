import { describe, expect, it } from 'vitest'
import { wireName, BUS_TOPICS } from './bus'

describe('事件名编码', () => {
  it('点分主题换成连字符', () => {
    expect(wireName('apps.changed')).toBe('apps-changed')
    expect(wireName('log.written')).toBe('log-written')
    expect(wireName('plugin.openRequested')).toBe('plugin-openRequested')
    expect(wireName('no-dots')).toBe('no-dots')
  })

  it('plugin.open-requested 与宿主直发的事件名一字不差', () => {
    // 宿主侧常量见 src-tauri/src/second_instance.rs 的 EVENT_OPEN_REQUESTED；
    // Tauri 事件名大小写敏感，驼峰写法会让订阅收不到任何事件。
    expect(wireName(BUS_TOPICS.PLUGIN_OPEN_REQUESTED)).toBe('plugin-open-requested')
  })

  it('每个订阅主题的传输名都符合 Tauri 的事件名规则', () => {
    // 与宿主 bus/bridge.rs 的 wire_name 单测逐条对应；Tauri 只接受
    // 字母数字与 - / : _，带点的名字会在 emit 时被直接拒绝。
    const valid = (name: string): boolean =>
      [...name].every((c) => /[A-Za-z0-9\-/:_]/.test(c))
    for (const topic of Object.values(BUS_TOPICS)) {
      expect(valid(wireName(topic)), `${topic} 的传输名不合法`).toBe(true)
    }
  })
})
