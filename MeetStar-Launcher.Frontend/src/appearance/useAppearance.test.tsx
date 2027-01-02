import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppearance } from './useAppearance'
import { installMockHost } from '../api/mock'
import type { AppearanceSettings } from '../types'

/** 构造一份合法的宿主快照，各字段与 types.ts 的 AppearanceSettings 对齐。 */
function hostSnapshot(overrides: Partial<AppearanceSettings> = {}): AppearanceSettings {
  return {
    windowFrame: 'customShadow',
    windowRadius: 8,
    theme: 'dark',
    material: 'acrylic',
    surface: 'opaque',
    accent: 'default',
    backgroundKind: 'none',
    backgroundOpacity: 80,
    showGameArtworkInTransparent: true,
    showGameArtworkInGrid: false,
    backgroundDim: 20,
    backgroundBlur: 0,
    wallpaperPath: '',
    homeArt: true,
    homeTitle: '',
    homeTagline: '',
    scanOnStart: true,
    locale: 'zh-CN',
    selectedGame: '',
    sidebarExpanded: true,
    sidebarWidth: 260,
    settingsSection: 'theme',
    logLevel: 'info',
    launches: [],
    ...overrides,
  }
}

/** 项目测试惯例：react-dom createRoot 直挂 hook 的探针组件，不用 testing-library。
 *  hook 每次渲染返回新对象，这里用 getter 始终转发到最新一次渲染的结果。 */
let mounted: { controller: ReturnType<typeof useAppearance>; unmount: () => Promise<void> } | null =
  null

async function mountHook(desktop: boolean): Promise<ReturnType<typeof useAppearance>> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  // 渲染期写入由 eslint-plugin-react-hooks 的测试豁免覆盖：
  // 探针组件的唯一职责就是把 hook 的返回值交给外部，这是测试脚手架本身的设计。
  const latestRef = { current: null as ReturnType<typeof useAppearance> | null }
  const Probe = (): null => {
    // 测试探针：把 hook 值递给外部。渲染期写 ref 由 react-compiler 豁免注释覆盖，
    // 本文件 vitest 环境下 hook 的返回值只被断言读取，不参与真实渲染。
    // eslint-disable-next-line react-hooks/immutability -- 测试探针，见上
    latestRef.current = useAppearance(desktop, (key) => key)
    return null
  }
  await act(async () => root.render(<Probe />))
  const proxy = new Proxy({} as ReturnType<typeof useAppearance>, {
    get: (_target, property) => Reflect.get(latestRef.current as object, property),
  })
  mounted = {
    controller: proxy,
    unmount: async () => {
      await act(async () => root.unmount())
      container.remove()
    },
  }
  return proxy
}

describe('useAppearance', () => {
  beforeEach(() => {
    localStorage.clear()
    installMockHost()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
  })

  afterEach(async () => {
    if (mounted) {
      await mounted.unmount()
      mounted = null
    }
    vi.restoreAllMocks()
  })

  it('applyHost 把宿主快照铺进各字段并写首帧缓存', async () => {
    const controller = await mountHook(true)
    act(() => {
      controller.applyHost(hostSnapshot({ theme: 'light', logLevel: 'warn' }))
    })
    expect(controller.theme).toBe('light')
    expect(controller.logLevel).toBe('warn')
    expect(controller.sharedConfig).toBe(true)
    expect(localStorage.getItem('meetstar.theme')).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('preview 只改本地不触发 IPC', async () => {
    const spy = vi.spyOn(await import('../api/bridge'), 'saveAppearance').mockResolvedValue()
    const controller = await mountHook(true)
    act(() => {
      controller.applyHost(hostSnapshot())
    })
    spy.mockClear()
    act(() => {
      controller.preview({ accent: '#ff0000' })
    })
    expect(controller.accent).toBe('#ff0000')
    expect(spy).not.toHaveBeenCalled()
  })

  it('update 在宿主快照就绪时整份回写', async () => {
    const spy = vi.spyOn(await import('../api/bridge'), 'saveAppearance').mockResolvedValue()
    const controller = await mountHook(true)
    act(() => {
      controller.applyHost(hostSnapshot())
    })
    await act(async () => {
      controller.update({ logLevel: 'error' })
    })
    expect(spy).toHaveBeenCalledTimes(1)
    const payload = spy.mock.calls[0]?.[0] as AppearanceSettings
    expect(payload.logLevel).toBe('error')
    expect(payload.theme).toBe('dark')
  })

  it('浏览器预览降级：update 不发起 IPC', async () => {
    const spy = vi.spyOn(await import('../api/bridge'), 'saveAppearance').mockResolvedValue()
    const controller = await mountHook(false)
    await act(async () => {
      controller.update({ scanOnStart: false })
    })
    expect(spy).not.toHaveBeenCalled()
    expect(controller.scanOnStart).toBe(false)
  })
})
