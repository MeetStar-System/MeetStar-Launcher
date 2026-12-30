import { describe, expect, it } from 'vitest'
import { resizeJellyAmplitude } from './resize-jelly'

describe('resizeJellyAmplitude', () => {
  it('returns null when both axes stay under the trigger threshold', () => {
    expect(resizeJellyAmplitude(3, -7, 900, 600)).toBeNull()
  })

  it('triggers once one axis reaches the threshold', () => {
    expect(resizeJellyAmplitude(8, 0, 900, 600)).not.toBeNull()
  })

  it('returns null for degenerate container sizes', () => {
    expect(resizeJellyAmplitude(120, 0, 0, 600)).toBeNull()
    expect(resizeJellyAmplitude(0, 120, 900, 0)).toBeNull()
  })

  it('caps the pop at the pixel limit before the ratio limit', () => {
    const wide = resizeJellyAmplitude(400, 0, 2400, 600)!
    const narrow = resizeJellyAmplitude(400, 0, 800, 600)!
    // 位移封顶 8px：宽容器 8/2400，窄容器 8/800
    expect(wide.x).toBeCloseTo(0.003333, 5)
    expect(narrow.x).toBeCloseTo(0.01, 5)
    expect(wide.x).toBeLessThan(narrow.x)
  })

  it('falls back to the ratio limit on very narrow containers', () => {
    // 400px 宽的容器上 8px 已是 2%，被 1.2% 的比例上限压住
    expect(resizeJellyAmplitude(400, 0, 400, 600)!.x).toBeCloseTo(0.012, 6)
  })

  it('grows the pop with the drag amount up to the cap', () => {
    const small = resizeJellyAmplitude(10, 0, 2000, 600)!.x
    const large = resizeJellyAmplitude(40, 0, 2000, 600)!.x
    const huge = resizeJellyAmplitude(600, 0, 2000, 600)!.x
    expect(small).toBeLessThan(large)
    // 32px 增量就到顶，再拖也是同一个幅度
    expect(huge).toBeCloseTo(large, 6)
  })

  it('picks the dominant axis by pixel delta, not by relative scale', () => {
    // 最大化窗口：宽 +800 / 高 +80，两轴都顶到 8px 封顶时矮轴的相对比例更大。
    // 主导轴必须跟随真正被拖动的边（横向），否则看到的是一列内容在变胖。
    const amplitude = resizeJellyAmplitude(800, 80, 2200, 1000)!
    expect(amplitude.x).toBeGreaterThan(0)
    expect(amplitude.y).toBeLessThan(0)
  })

  it('drives the cross axis against the dominant axis', () => {
    const amplitude = resizeJellyAmplitude(120, 0, 1000, 600)!
    expect(amplitude.x).toBeGreaterThan(0)
    expect(amplitude.y).toBeLessThan(0)
    // 副轴按 CROSS_AXIS 收窄，幅度是主轴的一半
    expect(amplitude.y).toBeCloseTo(-amplitude.x * 0.5, 6)
  })

  it('follows the height axis when the height change dominates', () => {
    const amplitude = resizeJellyAmplitude(6, 200, 1000, 600)!
    expect(amplitude.y).toBeGreaterThan(0)
    expect(amplitude.x).toBeLessThan(0)
  })

  it('keeps the same amplitude when the container shrinks', () => {
    // 缩放只朝外弹：缩小与放大的形变量一致，方向不参与计算
    expect(resizeJellyAmplitude(-120, 0, 1000, 600)).toEqual(
      resizeJellyAmplitude(120, 0, 1000, 600),
    )
  })
})
