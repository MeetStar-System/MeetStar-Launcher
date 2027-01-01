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
    killTweensOf: vi.fn(),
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

import {
  advanceSlider,
  cubicBezierToPath,
  easeOf,
  playCountUp,
  motionSpeed,
  previewMotionSpeed,
  inspectMotion,
  durations,
  setMotionSpeed,
  restoreMotionSpeed,
  prefersReducedMotion,
  playSettingsIcon,
  anchorDrawer,
  stretchSidebarPill,
  revealEmpty,
  playButtonRipple,
  replaySidebarIcon,
  playEnter,
  playSkeletonPulse,
  playWorkshopRows,
  transitionModsTab,
  transitionWorkshop,
} from './motion'
import gsap from 'gsap'
import { JELLY_MS, PHASES, PHASE_SCALE } from './app/resize-jelly'

describe('动效时长单位', () => {
  it('倍速按原始令牌计算，关闭与恢复不累积时长', () => {
    const sheet = document.createElement('style')
    sheet.textContent = ':root {--dur-enter: .21s; --dur-settings-icon: .9s}'
    document.head.appendChild(sheet)
    try {
      setMotionSpeed('2')
      expect(durations().enter).toBe(105)
      expect(document.documentElement.style.getPropertyValue('--dur-settings-icon')).toBe('450ms')
      previewMotionSpeed('0.25')
      expect(inspectMotion('dialog', false).duration).toBe(840)
      expect(localStorage.getItem('msl.motion-speed')).toBe('2')
      setMotionSpeed('0.5')
      expect(durations().enter).toBe(420)
      setMotionSpeed('0')
      expect(prefersReducedMotion()).toBe(true)
      expect(document.documentElement.hasAttribute('data-motion-off')).toBe(true)
      localStorage.setItem('msl.motion-speed', 'invalid')
      restoreMotionSpeed()
      expect(motionSpeed()).toBe('1')
      expect(durations().enter).toBe(210)
    } finally {
      sheet.remove()
      localStorage.removeItem('msl.motion-speed')
      restoreMotionSpeed()
    }
  })

  it.each(['900ms', '.9s'])('火箭按 %s 播放 900 毫秒', (duration) => {
    const button = document.createElement('button')
    button.dataset.section = 'launcher'
    button.innerHTML = '<svg class="settings-nav-icon"><g data-part="rocket"/></svg>'
    const icon = button.querySelector('svg')!
    icon.style.setProperty('--dur-settings-icon', duration)
    icon.getAnimations = () => []
    icon.animate = vi.fn()
    const animate = vi.fn()
    icon.querySelector('g')!.animate = animate
    document.body.append(button)
    try {
      playSettingsIcon(button)
    } finally {
      button.remove()
    }
    expect(animate).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ duration: 900 }),
    )
  })

  it.each([
    ['info', 'stem'],
    ['saves', 'disk'],
    ['dlc', 'flap'],
    ['mods', 'block'],
  ])('游戏导航 %s 重复激活时取消旧动作并重播', (section, part) => {
    const button = document.createElement('button')
    button.dataset.section = section
    button.innerHTML = `<svg class="settings-nav-icon"><g data-part="${part}"/></svg>`
    const icon = button.querySelector('svg')!
    icon.animate = vi.fn()
    icon.getAnimations = () => []
    const animate = vi.fn()
    icon.querySelector('g')!.animate = animate
    playSettingsIcon(button)
    const cancel = vi.fn()
    icon.getAnimations = () => [{ playState: 'running', cancel } as unknown as Animation]
    playSettingsIcon(button)
    expect(animate).toHaveBeenCalledTimes(2)
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('连点替换两层波纹，键盘从按钮中央扩散，禁用后跳过', () => {
    const button = document.createElement('button')
    const icon = document.createElement('span')
    icon.className = 'row-emblem'
    button.append(icon)
    button.getBoundingClientRect = () => new DOMRect(10, 10, 100, 40)
    icon.getBoundingClientRect = () => new DOMRect(20, 20, 20, 20)
    const original = HTMLElement.prototype.animate
    const animate = vi.fn(() => ({}) as Animation)
    HTMLElement.prototype.animate = animate
    try {
      const trigger = (detail: number) =>
        playButtonRipple({
          target: icon,
          currentTarget: button,
          detail,
          clientX: 35,
          clientY: 20,
        } as unknown as React.MouseEvent<HTMLElement>)
      trigger(1)
      expect(animate).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ clipPath: 'circle(0% at 25% 25%)' })]),
        expect.objectContaining({ id: 'button-ripple' }),
      )
      trigger(0)
      expect(animate).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ clipPath: 'circle(0% at 50% 50%)' })]),
        expect.objectContaining({ id: 'button-ripple' }),
      )
      expect(button.querySelectorAll('.icon-wave,.button-ripple')).toHaveLength(2)
      expect(button.querySelector<HTMLElement>('.icon-wave')?.style.left).toBe('20%')
      button.disabled = true
      trigger(1)
      expect(animate).toHaveBeenCalledTimes(4)
    } finally {
      HTMLElement.prototype.animate = original
    }
  })

  it.each(['sb-settings', 'sb-recent-game', 'downloads'])(
    '侧栏 %s 连点只保留最近一次播放',
    (kind) => {
      const button = document.createElement('button')
      button.className = kind
      button.innerHTML =
        kind === 'sb-recent-game'
          ? '<span class="sb-recent-emblem"></span>'
          : '<svg class="' + (kind === 'downloads' ? 'sb-download-arrow' : '') + '"></svg>'
      const cancel = vi.fn()
      const play = vi.fn(() => ({ cancel }) as unknown as Animation)
      button.firstElementChild!.animate = play
      replaySidebarIcon(button)
      replaySidebarIcon(button)
      expect(cancel).toHaveBeenCalledOnce()
      expect(play).toHaveBeenCalledTimes(2)
    },
  )

  it.each([-1, 1])('游戏页签从对应方向滑入并清理位移（%i）', (direction) => {
    const el = document.createElement('div')
    const set = vi.spyOn(gsap, 'set')
    try {
      playEnter(el, 'gameTab', { direction })
      expect(set).toHaveBeenCalledWith(el, expect.objectContaining({ x: 14 * direction }))
      expect(state.toCalls.at(-1)?.vars).toMatchObject({
        x: 0,
        opacity: 1,
        duration: durations().enter / 1000,
        clearProps: 'opacity,transform',
      })
    } finally {
      set.mockRestore()
    }
  })

  it('骨架屏将压缩后的秒值传给 GSAP', () => {
    const style = document.documentElement.style
    style.setProperty('--dur-skeleton', '1.1s')
    try {
      playSkeletonPulse(document.createElement('div'))
      expect(state.toCalls.at(-1)?.vars.duration).toBe(1.1)
    } finally {
      style.removeProperty('--dur-skeleton')
    }
  })
})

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

describe('分层与反向反馈', () => {
  it('侧栏反向从当前拉伸接续并取消旧动画', () => {
    const pill = document.createElement('div')
    const cancel = vi.fn()
    const animate = vi.fn(() => ({ cancel }) as unknown as Animation)
    pill.animate = animate
    stretchSidebarPill(pill, 220)
    const computed = vi
      .spyOn(window, 'getComputedStyle')
      .mockReturnValueOnce({ scale: '1 1.12' } as CSSStyleDeclaration)
    try {
      stretchSidebarPill(pill, -180)
    } finally {
      computed.mockRestore()
    }
    expect(cancel).toHaveBeenCalledOnce()
    expect(animate).toHaveBeenLastCalledWith(
      expect.arrayContaining([{ scale: '1 1.12' }, { scale: 'none' }]),
      expect.objectContaining({ id: 'sidebar-stretch' }),
    )
    stretchSidebarPill(pill, 0)
    expect(cancel).toHaveBeenCalledTimes(2)
  })
  it('抽屉基于所属容器测量触发点，展开期间保留返回坐标', () => {
    const root = document.createElement('div')
    const drawer = document.createElement('aside')
    const origin = document.createElement('button')
    root.append(drawer)
    root.getBoundingClientRect = () => new DOMRect(10, 30, 1000, 600)
    origin.getBoundingClientRect = () => new DOMRect(100, 90, 100, 40)
    Object.defineProperties(drawer, { offsetWidth: { value: 400 }, offsetHeight: { value: 600 } })
    anchorDrawer(drawer, origin)
    expect(drawer.style.getPropertyValue('--drawer-x')).toBe('-660px')
    expect(drawer.style.getPropertyValue('--drawer-y')).toBe('-220px')
    expect(drawer.style.getPropertyValue('--drawer-sx')).toBe('0.25')
    root.className = 'open'
    origin.getBoundingClientRect = () => new DOMRect(500, 90, 120, 40)
    anchorDrawer(drawer, origin)
    expect(drawer.style.getPropertyValue('--drawer-sx')).toBe('0.25')
  })
  it('空态与菜单使用有上限的分层延迟，关闭动效时跳过', () => {
    const panel = document.createElement('div')
    const delays: number[] = []
    for (let i = 0; i < 8; i++) {
      const item = document.createElement('button')
      item.setAttribute('role', 'menuitemradio')
      item.animate = (_frames, options) => {
        delays.push((options as KeyframeAnimationOptions).delay ?? 0)
        return { cancel: vi.fn() } as unknown as Animation
      }
      panel.append(item)
    }
    playEnter(panel, 'menu')
    expect(delays[1]).toBeGreaterThan(delays[0])
    expect(delays[7]).toBe(delays[5])
    revealEmpty(panel)
    expect(delays[15]).toBe(delays[11])
    const speed = motionSpeed()
    try {
      setMotionSpeed('0')
      revealEmpty(panel)
      playEnter(panel, 'menu')
      expect(delays).toHaveLength(16)
    } finally {
      previewMotionSpeed(speed)
    }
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

describe('滑块惯性', () => {
  it('快拖越过目标，慢拖经过小数位置，停住后都回到 60%', () => {
    function drag(steps: number) {
      let state = { position: 40, velocity: 0 }
      const samples: number[] = []
      for (let i = 1; i <= steps + 30; i++) {
        const target = 40 + 20 * Math.min(i / steps, 1)
        state = advanceSlider(state.position, state.velocity, target, 16, 80)
        samples.push(state.position)
      }
      expect(state.position).toBeCloseTo(60, 4)
      return samples
    }
    const slow = drag(100)
    expect(slow[20] - slow[19]).toBeCloseTo(0.2, 3)
    expect(Math.max(...slow)).toBeLessThan(60.1)
    expect(Math.max(...drag(2))).toBeGreaterThan(61)
  })

  it('同一段行程在不同刷新率下保持一致', () => {
    const first = advanceSlider(0, 0, 60, 8, 80)
    const second = advanceSlider(first.position, first.velocity, 60, 8, 80)
    expect(second.position).toBeCloseTo(advanceSlider(0, 0, 60, 16, 80).position, 8)
  })
})

it('工坊封面跟随详情布局变化，返回时落到恢复滚动后的原卡片', () => {
  const panel = document.createElement('section')
  panel.className = 'mods-manager'
  panel.innerHTML = '<button><span class="workshop-preview"><img /></span></button>'
  const trigger = panel.querySelector('button')!
  const card = trigger.querySelector('span')!
  const image = card.querySelector('img')!
  Object.defineProperties(image, { naturalWidth: { value: 640 }, naturalHeight: { value: 360 } })
  const detail = document.createElement('article')
  detail.className = 'workshop-detail'
  detail.innerHTML = '<div class="workshop-cover"><span class="workshop-slide"></span></div>'
  const slide = detail.querySelector('span')!
  const bounds = (el: HTMLElement, left: number, top: number, width: number, height: number) => {
    Object.defineProperties(el, {
      offsetWidth: { configurable: true, value: width },
      offsetHeight: { configurable: true, value: height },
    })
    el.getBoundingClientRect = () => new DOMRect(left, top, width, height)
  }
  bounds(card, 400, 260, 200, 200)
  bounds(slide, 50, 100, 640, 360)
  const sample = (value: number) => {
    const tween = state.toCalls.at(-1)!
    tween.target.value = value
    tween.vars.onUpdate!()
    const frame = document.querySelector<HTMLElement>('.workshop-flight')!
    return [frame.style.left, frame.style.top, frame.style.width, frame.style.height]
  }
  document.body.append(panel)
  try {
    transitionWorkshop(trigger, () => panel.append(detail))
    expect(sample(0.5)).toEqual(['225px', '180px', '420px', '280px'])
    bounds(slide, 50, 140, 640, 360)
    expect(sample(1)).toEqual(['50px', '140px', '640px', '360px'])
    state.toCalls.at(-1)!.vars.onComplete!()
    expect(slide.style.visibility).toBe('')
    transitionWorkshop(trigger, () => {
      detail.remove()
      bounds(card, 400, 280, 200, 200)
    })
    expect(sample(1)).toEqual(['400px', '280px', '200px', '200px'])
    state.toCalls.at(-1)!.vars.onComplete!()
    expect(card.style.visibility).toBe('')
    expect(document.querySelector('.workshop-flight')).toBeNull()
  } finally {
    panel.remove()
    document.querySelector('.workshop-flight')?.remove()
  }
})

it('工坊只让可见行错开入场，同一行共用延迟', () => {
  const list = document.createElement('div')
  list.getBoundingClientRect = () => new DOMRect(0, 100, 500, 300)
  for (const top of [0, 90, 90, 230, 400]) {
    const card = document.createElement('article')
    card.className = 'workshop-card'
    card.getBoundingClientRect = () => new DOMRect(0, top, 150, 100)
    list.append(card)
  }
  const start = state.toCalls.length
  const stop = playWorkshopRows(list)
  const delays = state.toCalls.slice(start).map(({ vars }) => vars.delay)
  expect(delays).toHaveLength(3)
  expect(delays[0]).toEqual(delays[1])
  expect(delays[2]).toBeGreaterThan(Number(delays[0]))
  stop()
})

it('分区控件变化时先退场，复用控件时立即更新内容且不重播动画', () => {
  const panel = document.createElement('section')
  panel.innerHTML = '<div class="mods-pack-actions"><button></button></div>'
  document.body.append(panel)
  const update = vi.fn()
  try {
    transitionModsTab(panel, 'tools', update)
    expect(update).not.toHaveBeenCalled()
    state.toCalls.at(-1)!.vars.onComplete!()
    expect(update).toHaveBeenCalledTimes(1)
    const count = state.toCalls.length
    transitionModsTab(panel, 'none', update)
    expect(update).toHaveBeenCalledTimes(1)
    transitionModsTab(panel, 'content', update)
    expect(update).toHaveBeenCalledTimes(2)
    expect(state.toCalls).toHaveLength(count)
  } finally {
    panel.remove()
  }
})
