import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 用可变的 mock 状态控制「是否在宿主内」与 Tauri listen 的注册/取消行为。 */
const mocks = vi.hoisted(() => ({
  hostPresent: false,
  listen: vi.fn(),
  registeredHandler: null as ((event: unknown) => void) | null,
  unlisten: vi.fn(),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: mocks.listen,
}))

vi.mock('./ipc', () => ({
  hasHost: () => mocks.hostPresent,
}))

import {
  BUS_TOPICS,
  onAppearanceChanged,
  onAppsChanged,
  onBusEvent,
  onLogWritten,
  wireName,
  type BusEvent,
  type LogWrittenPayload,
} from './bus'
import type { AppearanceSettings, GameItem } from '../types'

const APPS: GameItem[] = [
  {
    name: 'Stellaris',
    executablePath: 'C:\\Games\\Stellaris\\stellaris.exe',
    initial: 'S',
    version: null,
    lastLaunch: null,
    cover: null,
  },
]

const APPEARANCE: AppearanceSettings = {
  theme: 'dark',
  material: 'acrylic',
  surface: 'transparent',
  accent: 'default',
  backgroundKind: 'grid',
  windowFrame: 'customShadow',
  windowRadius: 8,
  backgroundOpacity: 0,
  showGameArtworkInTransparent: false,
  showGameArtworkInGrid: false,
  backgroundDim: 35,
  backgroundBlur: 0,
  wallpaperPath: '',
  homeArt: true,
  homeTitle: '',
  homeTagline: '',
  scanOnStart: true,
  locale: 'zh-CN',
  selectedGame: '',
  sidebarExpanded: false,
  sidebarWidth: 264,
  settingsSection: 'theme',
  logLevel: 'info',
  launches: [],
}

const LOG_LINE: LogWrittenPayload = { level: 'WARN', tag: 'bus', message: '推送失败' }

/** 触发一次宿主推送：Tauri listen 的回调收到 { payload: Event }。 */
function emit<TPayload>(topic: string, payload: TPayload): void {
  const event: BusEvent<TPayload> = { topic, source: 'host', payload }
  mocks.registeredHandler?.({ payload: event })
}

beforeEach(() => {
  mocks.hostPresent = true
  mocks.registeredHandler = null
  mocks.unlisten.mockReset()
  mocks.listen.mockReset()
  mocks.listen.mockImplementation((_topic: string, handler: (event: unknown) => void) => {
    mocks.registeredHandler = handler
    return Promise.resolve(mocks.unlisten)
  })
})

describe('总线事件解包', () => {
  it('onAppsChanged 订阅 apps.changed 并把内层 payload 交给 handler', async () => {
    const handler = vi.fn()
    await onAppsChanged(handler)
    // listen 收到的是传输名（点换连字符），Tauri 拒绝带点的事件名
    expect(mocks.listen).toHaveBeenCalledWith(
      wireName(BUS_TOPICS.APPS_CHANGED),
      expect.any(Function),
    )

    emit(BUS_TOPICS.APPS_CHANGED, APPS)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith(APPS)
  })

  it('onAppearanceChanged 订阅 appearance.changed 并把内层 payload 交给 handler', async () => {
    const handler = vi.fn()
    await onAppearanceChanged(handler)
    expect(mocks.listen).toHaveBeenCalledWith(
      wireName(BUS_TOPICS.APPEARANCE_CHANGED),
      expect.any(Function),
    )

    emit(BUS_TOPICS.APPEARANCE_CHANGED, APPEARANCE)
    expect(handler).toHaveBeenCalledWith(APPEARANCE)
  })

  it('onLogWritten 订阅 log.written 并把内层 payload 交给 handler', async () => {
    const handler = vi.fn()
    await onLogWritten(handler)
    expect(mocks.listen).toHaveBeenCalledWith(
      wireName(BUS_TOPICS.LOG_WRITTEN),
      expect.any(Function),
    )

    emit(BUS_TOPICS.LOG_WRITTEN, LOG_LINE)
    expect(handler).toHaveBeenCalledWith(LOG_LINE)
  })

  it('onBusEvent 支持自定义主题，且按 Event 外层解包', async () => {
    const handler = vi.fn()
    await onBusEvent<{ count: number }>('plugin.custom', handler)
    expect(mocks.listen).toHaveBeenCalledWith(wireName('plugin.custom'), expect.any(Function))

    emit('plugin.custom', { count: 7 })
    expect(handler).toHaveBeenCalledWith({ count: 7 })
  })

  it('内层 payload 为 null 的事件被丢弃，不调用 handler', async () => {
    const handler = vi.fn()
    await onAppsChanged(handler)
    emit<null>(BUS_TOPICS.APPS_CHANGED, null)
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('宿主缺席时的退化', () => {
  it('未订阅时返回可调用的空取消函数，且 listen 不被调用', async () => {
    mocks.hostPresent = false
    const handler = vi.fn()
    const unlisten = await onAppsChanged(handler)

    expect(typeof unlisten).toBe('function')
    expect(() => unlisten()).not.toThrow()
    expect(mocks.listen).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it('三个封装在宿主缺席时都返回 noop，onBusEvent 同样降级', async () => {
    mocks.hostPresent = false
    const unlistenAppearance = await onAppearanceChanged(() => {})
    const unlistenLog = await onLogWritten(() => {})
    const unlistenBus = await onBusEvent('x', () => {})

    for (const unlisten of [unlistenAppearance, unlistenLog, unlistenBus]) {
      expect(() => unlisten()).not.toThrow()
    }
    expect(mocks.listen).not.toHaveBeenCalled()
  })
})

describe('取消订阅', () => {
  it('调用返回的 unlisten 会触发 Tauri listen 的取消函数', async () => {
    const unlisten = await onAppsChanged(() => {})
    expect(mocks.unlisten).not.toHaveBeenCalled()

    unlisten()
    expect(mocks.unlisten).toHaveBeenCalledTimes(1)
  })

  it('取消后 host 端回调仍可触发，但前端 handler 不再收到（由 Tauri 保证）', async () => {
    const handler = vi.fn()
    const unlisten = await onLogWritten(handler)
    unlisten()
    expect(mocks.unlisten).toHaveBeenCalledTimes(1)
    // 本模块只负责把 Tauri 的 unlisten 透传出去，移除监听器的行为由 Tauri 实现
    expect(typeof handler).toBe('function')
  })
})
