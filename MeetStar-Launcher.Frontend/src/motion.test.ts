import { beforeEach, describe, expect, it, vi } from 'vitest'

interface CapturedVars {
  duration?: number
  ease?: string
  yoyo?: boolean
  repeat?: number
  onUpdate?: () => void
  onComplete?: () => void
  [key: string]: unknown
}

interface CapturedTo {
  target: { value?: number }
  vars: CapturedVars
}

const state = vi.hoisted(() => ({
  toCalls: [] as CapturedTo[],
  parseEase: vi.fn(() => () => 0.5),
  registerPlugin: vi.fn(),
}))

vi.mock('gsap', () => {
  const tween = { kill: () => undefined }
  const gsap = {
    registerPlugin: state.registerPlugin,
    parseEase: state.parseEase,
    to: (target: unknown, vars: Record<string, unknown>) => {
      state.toCalls.push({ target: target as CapturedTo['target'], vars: vars as CapturedVars })
      return tween
    },
    set: () => tween,
    timeline: () => ({
      to() {
        return this
      },
      kill() {},
    }),
  }
  return { default: gsap, gsap }
})

vi.mock('gsap/CustomEase', () => ({ CustomEase: { create: () => () => 0.5 } }))

import { cubicBezierToPath, easeOf, playCountUp } from './motion'
import { JELLY_MS, PHASES, PHASE_SCALE } from './app/resize-jelly'

describe('cubicBezierToPath', () => {
  it('把令牌字面值改写成 CustomEase 的 SVG path', () => {
    expect(cubicBezierToPath('cubic-bezier(0.16, 1, 0.3, 1)')).toBe('M0,0 C0.16,1 0.3,1 1,1')
  })

  it('接受负控制点与多余空白', () => {
    expect(cubicBezierToPath('  cubic-bezier( -0.2 , 0.8 , 0.3 , 1.56 )  ')).toBe(
      'M0,0 C-0.2,0.8 0.3,1.56 1,1',
    )
  })

  it('参数个数或函数名不对时返回 null', () => {
    expect(cubicBezierToPath('cubic-bezier(0.2, 0.8, 0.3)')).toBeNull()
    expect(cubicBezierToPath('ease(0.2, 0.8, 0.3, 1)')).toBeNull()
    expect(cubicBezierToPath('linear')).toBeNull()
  })
})

describe('easeOf', () => {
  beforeEach(() => {
    state.parseEase.mockClear()
    state.registerPlugin.mockClear()
  })

  it('未知令牌回退 GSAP 内置曲线', () => {
    expect(easeOf('--ease-unknown')).toBe('power2.out')
  })
})

describe('playCountUp', () => {
  beforeEach(() => {
    state.toCalls.length = 0
  })

  it('from 等于 to 时只写一次终值，不生成补间', () => {
    const el = { textContent: '' } as HTMLElement
    playCountUp(el, 4, 4, (value) => `${value} 个`)
    expect(el.textContent).toBe('4 个')
    expect(state.toCalls).toHaveLength(0)
  })

  it('补间逐帧写 textContent，结束时落到终值', () => {
    const el = { textContent: '' } as HTMLElement
    playCountUp(el, 0, 5, (value) => `${value} 个`)
    expect(el.textContent).toBe('0 个')
    expect(state.toCalls).toHaveLength(1)

    const { target, vars } = state.toCalls[0]
    const seen: number[] = []
    for (let step = 1; step <= 5; step += 1) {
      target.value = step
      vars.onUpdate?.()
      seen.push(Number.parseInt(el.textContent, 10))
    }
    vars.onComplete?.()

    expect(seen).toEqual([1, 2, 3, 4, 5])
    expect(seen.every((value, index) => index === 0 || value >= seen[index - 1])).toBe(true)
    expect(el.textContent).toBe('5 个')
  })
})

describe('果冻相位', () => {
  it('落点与系数长度一致，末相位归位、末系数归零', () => {
    expect(PHASES).toHaveLength(PHASE_SCALE.length)
    expect(PHASES[PHASES.length - 1]).toBe(1)
    expect(PHASE_SCALE[PHASE_SCALE.length - 1]).toBe(0)
    expect(PHASE_SCALE[0]).toBe(1)
  })

  it('相位严格递增且时长为正', () => {
    expect(PHASES.every((phase, index) => index === 0 || phase > PHASES[index - 1])).toBe(true)
    expect(JELLY_MS).toBeGreaterThan(0)
  })
})
