import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachResizeJelly } from './resize-jelly'

/**
 * jsdom 没有 ResizeObserver，GSAP 的 timeline 在这里也用替身：
 * 观察回调由用例自己触发，时间线只记录补间目标与调用次数。
 * 被测的是调度逻辑（基准、停稳延时、打断、减少动效），不是 GSAP 自身。
 */
type ObserverCallback = (entries: { contentRect: { width: number; height: number } }[]) => void

const { timelineSpy, timelineKill, setSpy } = vi.hoisted(() => ({
  timelineSpy: vi.fn(),
  timelineKill: vi.fn(),
  setSpy: vi.fn(),
}))

vi.mock('gsap', () => {
  const timeline = () => {
    const line = {
      to: vi.fn(() => line),
      kill: timelineKill,
    }
    timelineSpy(line)
    return line
  }
  const gsap = { timeline, set: setSpy }
  return { default: gsap, gsap }
})

vi.mock('../motion', () => ({
  prefersReducedMotion: () => reducedMotion,
  motionSpeed: () => '1',
}))

let reducedMotion = false
let observerCallback: ObserverCallback | null = null
let observerDisconnected = false

class FakeResizeObserver {
  constructor(callback: ObserverCallback) {
    observerCallback = callback
  }
  observe = observeSpy
  unobserve() {}
  disconnect() {
    observerDisconnected = true
  }
}

const observeSpy = vi.fn()

function fakeElement(): HTMLElement {
  return {} as HTMLElement
}

function resize(width: number, height: number) {
  observerCallback?.([{ contentRect: { width, height } }])
}

describe('attachResizeJelly', () => {
  beforeEach(() => {
    reducedMotion = false
    observerCallback = null
    observerDisconnected = false
    observeSpy.mockClear()
    timelineSpy.mockClear()
    timelineKill.mockClear()
    setSpy.mockClear()
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('只观察铺满窗口的根元素，避免切页改变主区尺寸时回弹', () => {
    const detach = attachResizeJelly(document.createElement('main'))
    expect(observeSpy).toHaveBeenCalledExactlyOnceWith(document.documentElement)
    detach()
  })

  it('records the first size without animating', () => {
    attachResizeJelly(fakeElement())
    resize(1000, 600)
    vi.advanceTimersByTime(500)
    expect(timelineSpy).not.toHaveBeenCalled()
  })

  it('starts one timeline after a real change settles', () => {
    attachResizeJelly(fakeElement())
    resize(1000, 600)
    resize(1140, 600)
    vi.advanceTimersByTime(500)
    expect(timelineSpy).toHaveBeenCalledTimes(1)
    // 四个相位各一条补间
    expect(timelineSpy.mock.calls[0][0].to).toHaveBeenCalledTimes(4)
  })

  it('waits for the drag to settle before playing', () => {
    attachResizeJelly(fakeElement())
    resize(1000, 600)
    // 每 60ms 变一次，短于 110ms 的停稳窗口：中途一帧都不该弹
    for (let step = 1; step <= 6; step += 1) {
      resize(1000 + step * 20, 600)
      vi.advanceTimersByTime(60)
    }
    expect(timelineSpy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    expect(timelineSpy).toHaveBeenCalledTimes(1)
  })

  it('measures the delta across the whole drag, not per frame', () => {
    attachResizeJelly(fakeElement())
    resize(1000, 600)
    // 每帧只动 4px（单帧在阈值以下），累计 24px 仍应该弹
    for (let step = 1; step <= 6; step += 1) {
      resize(1000 + step * 4, 600)
      vi.advanceTimersByTime(60)
    }
    vi.advanceTimersByTime(500)
    expect(timelineSpy).toHaveBeenCalledTimes(1)
  })

  it('skips the pop when the system asks for reduced motion', () => {
    reducedMotion = true
    attachResizeJelly(fakeElement())
    resize(1000, 600)
    resize(1200, 600)
    vi.advanceTimersByTime(500)
    expect(timelineSpy).not.toHaveBeenCalled()
  })

  it('kills the previous timeline before starting a new one', () => {
    attachResizeJelly(fakeElement())
    resize(1000, 600)
    resize(1200, 600)
    vi.advanceTimersByTime(500)
    // 第二段在上一段还没播完时开始
    resize(1400, 600)
    vi.advanceTimersByTime(500)
    expect(timelineSpy).toHaveBeenCalledTimes(2)
    expect(timelineKill).toHaveBeenCalledTimes(1)
  })

  it('还原时先向内缓冲，途中关闭动画会清除残余形变', () => {
    const element = fakeElement()
    attachResizeJelly(element)
    resize(1600, 1000)
    resize(1000, 600)
    vi.advanceTimersByTime(500)
    const line = timelineSpy.mock.calls[0][0]
    expect(line.to.mock.calls[0][1].scaleX).toBeLessThan(1)
    reducedMotion = true
    resize(1200, 720)
    vi.advanceTimersByTime(500)
    expect(timelineKill).toHaveBeenCalledOnce()
    expect(setSpy).toHaveBeenCalledWith(element, { clearProps: 'transform' })
  })

  it('disconnects the observer and drops pending work on teardown', () => {
    const detach = attachResizeJelly(fakeElement())
    resize(1000, 600)
    resize(1200, 600)
    detach()
    expect(observerDisconnected).toBe(true)
    vi.advanceTimersByTime(500)
    expect(timelineSpy).not.toHaveBeenCalled()
  })

  it('clears the inline transform on teardown', () => {
    // kill 只停补间，内联 transform 会留在半途那一帧；teardown 必须清掉
    const detach = attachResizeJelly(fakeElement())
    resize(1000, 600)
    resize(1200, 600)
    vi.advanceTimersByTime(500)
    expect(timelineSpy).toHaveBeenCalledTimes(1)
    // 补间的 onComplete 会清一次，teardown 再清一次
    setSpy.mockClear()
    detach()
    expect(setSpy).toHaveBeenCalledWith(expect.anything(), { clearProps: 'transform' })
  })

  it('returns a no-op when the runtime lacks ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const detach = attachResizeJelly(fakeElement())
    expect(() => detach()).not.toThrow()
  })
})
