import { flushSync } from 'react-dom'
import gsap from 'gsap'
import { CustomEase } from 'gsap/CustomEase'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * 动效原语层：读取 tokens.css 的时长/缓动令牌，给 GSAP 提供统一的入场与出场。
 *
 * 约束：
 * - CSS 里保留 hover/press 等 micro-transition，GSAP 管理生命周期与布局补间；
 * - prefers-reduced-motion 下 main.css 的全局降级会把 CSS 动画压到 1ms，
 *   GSAP 不吃 CSS 降级，这里显式判断并把时长压到 0；
 * - 时长统一换算为 ms，GSAP 侧统一 /1000 转 s。
 */

let cachedDuration: Record<string, number> | null = null
let reducedMotionQuery: MediaQueryList | undefined

// 生产构建会将 900ms 压缩成 .9s，Web Animations 的数字时长始终按毫秒解释。
function durationMs(raw: string, fallback: number): number {
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(raw.trim())
  if (!match) return fallback
  const value = Number(match[1]) * (match[2] === 's' ? 1000 : 1)
  return Number.isFinite(value) ? value : fallback
}

/** 启动器界面动画倍速，0 跳过动画。 */
/** 开发预览额外提供四分之一速，不改变用户设置的滑块档位。 */
export const previewSpeeds = ['0', '0.25', '0.5', '1', '1.5', '2'] as const
/** 设置页可保存的速度。 */
export const motionSpeeds = previewSpeeds.filter((value) => value !== '0.25')
type MotionSpeed = (typeof motionSpeeds)[number]
const speedKey = 'msl.motion-speed'
let speed: (typeof previewSpeeds)[number] = '1'

/** 按实际入场预设和退场令牌读取开发预览参数。 */
export function inspectMotion(variant: 'pop' | 'dialog' | 'menu', leaving: boolean) {
  const timing = durations()
  const preset = enterPreset(variant, timing)
  const token = leaving || variant === 'pop' ? '--ease' : '--ease-swift'
  const curve =
    getComputedStyle(document.documentElement).getPropertyValue(token).trim() ||
    EASE_FALLBACK[token]
  return {
    duration: prefersReducedMotion() ? 0 : leaving ? timing.fast : preset.duration,
    curve,
    path: cubicBezierToPath(curve),
  }
}

/** 设置页只显示可保存的档位。 */
export function savedMotionSpeed(): MotionSpeed {
  return speed === '0.25' ? '1' : speed
}

/** 滚动时标出仍有内容的边缘，离开滚动状态后移除提示。 */
export function trackScrollEdges(root: HTMLElement) {
  const active = new Map<HTMLElement, number>()
  function reset(target: HTMLElement) {
    delete target.dataset.scrollEdges
    window.clearTimeout(active.get(target))
    active.delete(target)
  }
  function scroll(event: Event) {
    const target = event.target
    if (
      !(target instanceof HTMLElement) ||
      !target.matches('.settings-content,.sb-nav,.recent-list,.ui-select-options,.main')
    )
      return
    if (prefersReducedMotion()) {
      reset(target)
      return
    }
    const start = target.scrollTop > 1
    const end = target.scrollTop + target.clientHeight < target.scrollHeight - 1
    const next = start ? (end ? 'both' : 'top') : end ? 'bottom' : ''
    if (target.dataset.scrollEdges !== next) target.dataset.scrollEdges = next
    window.clearTimeout(active.get(target))
    active.set(
      target,
      window.setTimeout(() => reset(target), durations().drawer),
    )
  }
  root.addEventListener('scroll', scroll, { capture: true, passive: true })
  return () => {
    root.removeEventListener('scroll', scroll, true)
    active.forEach((_, element) => reset(element))
  }
}

/** 读取当前倍速，供设置页和固定时长的补间使用。 */
export function motionSpeed(): (typeof previewSpeeds)[number] {
  return speed
}

/** 仅切换当前页面的倍速，开发预览不写入用户偏好。 */
export function previewMotionSpeed(next: (typeof previewSpeeds)[number]): void {
  const root = document.documentElement
  const tokens = [
    '--stagger',
    ...[
      'delete-mark',
      'toast',
      'toast-exit',
      'toast-mark',
      'toast-draw',
      'toast-delay',
      'press',
      'fast',
      'base',
      'enter',
      'layout',
      'drawer',
      'settings-icon',
      'skeleton',
      'spin',
      'button-spin',
    ].map((key) => '--dur-' + key),
  ]
  // 先还原样式表原值，连续切换倍速时始终以原始时长为基准。
  for (const token of tokens) root.style.removeProperty(token)
  if (next !== '1' && next !== '0') {
    const style = getComputedStyle(root)
    for (const token of tokens) {
      const ms = durationMs(style.getPropertyValue(token), 0)
      if (ms) root.style.setProperty(token, ms / Number(next) + 'ms')
    }
  }
  root.toggleAttribute('data-motion-off', next === '0')
  speed = next
  cachedDuration = null
}

/** 首帧前恢复倍速，存储不可用或值无效时沿用默认速度。 */
export function restoreMotionSpeed(): void {
  try {
    const stored = localStorage.getItem(speedKey)
    previewMotionSpeed(motionSpeeds.find((value) => value === stored) ?? '1')
  } catch {
    previewMotionSpeed('1')
  }
}

/** 保存成功后立即应用，存储异常由设置页提示。 */
export function setMotionSpeed(next: MotionSpeed): void {
  localStorage.setItem(speedKey, next)
  previewMotionSpeed(next)
}

/** tokens.css 的 --dur-*，按毫秒读取；CSS 未就绪时回退到与令牌表一致的字面值 */
export function durations(): Record<string, number> {
  if (cachedDuration) return cachedDuration
  const fallback: Record<string, number> = {
    'delete-mark': 1250,
    toast: 620,
    'toast-exit': 260,
    'toast-mark': 500,
    'toast-draw': 400,
    'toast-delay': 220,
    press: 80,
    fast: 110,
    base: 170,
    enter: 210,
    layout: 360,
    drawer: 460,
    stagger: 26,
    skeleton: 1100,
  }
  try {
    const style = getComputedStyle(document.documentElement)
    const read = (name: string): number =>
      durationMs(style.getPropertyValue(`--dur-${name}`), fallback[name] ?? 170)
    cachedDuration = {
      'delete-mark': read('delete-mark'),
      toast: read('toast'),
      'toast-exit': read('toast-exit'),
      'toast-mark': read('toast-mark'),
      'toast-draw': read('toast-draw'),
      'toast-delay': read('toast-delay'),
      press: read('press'),
      fast: read('fast'),
      base: read('base'),
      enter: read('enter'),
      layout: read('layout'),
      drawer: read('drawer'),
      stagger: durationMs(style.getPropertyValue('--stagger'), fallback.stagger),
      skeleton: read('skeleton'),
    }
  } catch {
    cachedDuration = fallback
  }
  return cachedDuration
}

/** 系统要求减少动效时所有 GSAP 补间时长归零（对齐 main.css 的全局降级语义） */
export function prefersReducedMotion(): boolean {
  reducedMotionQuery ??= window.matchMedia?.('(prefers-reduced-motion: reduce)')
  return speed === '0' || !!reducedMotionQuery?.matches
}

/** 独立平移避免覆盖弹窗入场的缩放，关闭或再次提醒时取消。 */
export function shakeDialog(panel: HTMLElement): (() => void) | undefined {
  if (prefersReducedMotion() || !panel.animate) return
  const animation = panel.animate(
    [0, -6, 5, -3, 2, 0].map((x) => ({ translate: `${x}px 0`, easing: 'ease-in-out' })),
    { duration: durations().drawer },
  )
  return () => animation.cancel()
}

function seconds(ms: number): number {
  return (prefersReducedMotion() ? 0 : ms) / 1000
}

/**
 * tokens.css 的 --ease-* 缓动名 → 该令牌的 cubic-bezier 字面值。
 * CSS 未就绪（单测、SSR）时回退到与 tokens.css 一致的值，
 * 保证同一变体在 CSS 与 GSAP 两侧落到同一条曲线，而非 power/back 的视觉近似。
 */
const EASE_FALLBACK: Record<string, string> = {
  '--ease': 'cubic-bezier(0.2, 0.8, 0.3, 1)',
  '--ease-out': 'cubic-bezier(0.16, 1, 0.3, 1)',
  '--ease-spring': 'cubic-bezier(0.22, 1.18, 0.36, 1)',
  '--ease-overshoot': 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  '--ease-swift': 'cubic-bezier(0.45, 0, 0.15, 1)',
}

/** 悬停时提示侧栏的切换方向，点击后的实际位置由展开状态决定。 */
export function previewSidebarToggle(button: HTMLButtonElement): Animation | undefined {
  const divider = button.querySelector<SVGPathElement>('.sb-divider')
  if (!divider?.animate || prefersReducedMotion()) return
  const offset = button.getAttribute('aria-expanded') === 'true' ? '-2.5px' : '2.5px'
  const easing =
    getComputedStyle(divider).getPropertyValue('--ease-swift').trim() ||
    EASE_FALLBACK['--ease-swift']
  return divider.animate(
    [{ translate: '0px', easing }, { translate: offset, easing }, { translate: '0px' }],
    { duration: durations().drawer + durations().enter },
  )
}

/** 首页门扇绕左侧打开再合上，每次激活都从头播放。 */
export function playHomeDoor(button: HTMLButtonElement): void {
  const door = button.querySelector<SVGPathElement>('.sb-door')
  if (!door?.animate || prefersReducedMotion()) return
  const animations = door.getAnimations()
  for (const animation of animations) animation.cancel()
  const easing =
    getComputedStyle(door).getPropertyValue('--ease-swift').trim() || EASE_FALLBACK['--ease-swift']
  door.animate(
    [
      { transform: 'none', easing },
      { transform: 'skewY(24deg) scaleX(0.18)', offset: 0.42 },
      { transform: 'skewY(24deg) scaleX(0.18)', offset: 0.6, easing },
      { transform: 'none' },
    ],
    { duration: durations().drawer + durations().enter },
  )
}

/** 委托导航点击，键盘激活从中心扩散。独立装饰层保留按钮焦点和图标动画。 */
export function playButtonRipple(event: React.MouseEvent<HTMLElement>): void {
  const button = event.target instanceof Element ? event.target.closest('button') : null
  if (
    !button ||
    !event.currentTarget.contains(button) ||
    button.disabled ||
    button.getAttribute('aria-busy') === 'true' ||
    prefersReducedMotion() ||
    !button.animate
  )
    return
  const rect = button.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const pointer = event.detail || event.type === 'pointerdown'
  const x = pointer ? (100 * (event.clientX - rect.left)) / rect.width : 50
  const y = pointer ? (100 * (event.clientY - rect.top)) / rect.height : 50
  const origin = ' at ' + x + '% ' + y + '%)'
  const icon = button.querySelector('.row-emblem, svg, img')?.getBoundingClientRect()
  for (const old of button.querySelectorAll(':scope > .button-ripple, :scope > .icon-wave')) {
    old.getAnimations?.().forEach((animation) => animation.cancel())
    old.remove()
  }
  const wave = document.createElement('span')
  wave.className = 'button-ripple'
  wave.setAttribute('aria-hidden', 'true')
  button.append(wave)
  const easing =
    getComputedStyle(button).getPropertyValue('--ease-swift').trim() ||
    EASE_FALLBACK['--ease-swift']
  const animation = wave.animate(
    [
      { clipPath: 'circle(0%' + origin, opacity: 0.19 },
      { clipPath: 'circle(58%' + origin, opacity: 0.1, offset: 0.62 },
      { clipPath: 'circle(142%' + origin, opacity: 0 },
    ],
    { id: 'button-ripple', duration: durations().drawer + durations().fast, easing },
  )
  animation.onfinish = animation.oncancel = () => wave.remove()
  if (!icon?.width) return
  const ring = document.createElement('span')
  ring.className = 'icon-wave'
  ring.setAttribute('aria-hidden', 'true')
  ring.style.left = ((icon.left + icon.width / 2 - rect.left) * 100) / rect.width + '%'
  ring.style.top = ((icon.top + icon.height / 2 - rect.top) * 100) / rect.height + '%'
  ring.style.width = Math.min(icon.width, icon.height, 20) + 'px'
  button.append(ring)
  const pulse = ring.animate(
    [
      { transform: 'scale(.72)', opacity: 0.12 },
      { transform: 'scale(1.12)', opacity: 0.32, offset: 0.32 },
      { transform: 'scale(1.75)', opacity: 0 },
    ],
    { id: 'icon-wave', duration: durations().drawer, easing },
  )
  pulse.onfinish = pulse.oncancel = () => ring.remove()
}

/** 记录抽屉触发点。展开和收回使用同一组坐标，反向时交给 CSS 从当前帧接续。 */
export function anchorDrawer(drawer: HTMLElement | null, trigger: HTMLElement) {
  if (!drawer || prefersReducedMotion()) return
  const root = drawer.parentElement
  if (!root || root.classList.contains('open')) return
  const bounds = root.getBoundingClientRect()
  const rect = trigger.getBoundingClientRect()
  if (!rect.width || !drawer.offsetWidth || !drawer.offsetHeight) return
  const moving = drawer.getAnimations?.().some((a) => a.playState === 'running')
  if (!moving) drawer.style.transition = 'none'
  drawer.style.setProperty(
    '--drawer-x',
    rect.left + rect.width / 2 - bounds.right + drawer.offsetWidth / 2 + 'px',
  )
  drawer.style.setProperty(
    '--drawer-y',
    rect.top + rect.height / 2 - bounds.top - bounds.height / 2 + 'px',
  )
  drawer.style.setProperty('--drawer-sx', String(Math.min(1, rect.width / drawer.offsetWidth)))
  drawer.style.setProperty('--drawer-sy', String(Math.min(1, rect.height / drawer.offsetHeight)))
  if (!moving) {
    void drawer.offsetHeight
    drawer.style.removeProperty('transition')
  }
}

/** 侧栏和页内导航共用定位与形变，尺寸观测器重复报告相同位置时不重播。 */
export function positionIndicator(indicator: HTMLElement, target: HTMLElement, ready: boolean) {
  const top = target.offsetTop
  if (ready && indicator.dataset.top !== String(top)) {
    stretchSidebarPill(
      indicator,
      target.getBoundingClientRect().top - indicator.getBoundingClientRect().top,
    )
  }
  indicator.dataset.top = String(top)
  indicator.style.height = target.offsetHeight + 'px'
  indicator.style.transform = 'translate3d(0,' + top + 'px,0)'
}

// 只为指针下的一张封面创建光斑，每帧合并高频移动事件，不触发 React 渲染。
function attachCardLight(stage: HTMLElement) {
  let current: HTMLElement | null = null
  let frame: number | null = null
  let x = 0,
    y = 0
  function clear() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    if (!current) return
    delete current.dataset.lit
    current.style.removeProperty('--light-x')
    current.style.removeProperty('--light-y')
    current = null
  }
  function move(event: PointerEvent) {
    const target =
      event.target instanceof Element && event.pointerType === 'mouse'
        ? event.target.closest<HTMLElement>(
            '.col-art,.workshop-show .workshop-preview,button.mods-cover',
          )
        : null
    if (target !== current) clear()
    if (!target) return
    if (prefersReducedMotion() || target.closest('[disabled],[inert],[aria-busy="true"]')) {
      clear()
      return
    }
    current = target
    x = event.clientX
    y = event.clientY
    if (frame !== null) return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!target.isConnected) {
        clear()
        return
      }
      const bounds = target.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const { offsetWidth, offsetHeight } = target
      target.style.setProperty(
        '--light-x',
        String(((x - bounds.left) * offsetWidth) / bounds.width) + 'px',
      )
      target.style.setProperty(
        '--light-y',
        String(((y - bounds.top) * offsetHeight) / bounds.height) + 'px',
      )
      target.dataset.lit = ''
    })
  }
  stage.addEventListener('pointermove', move, { passive: true })
  stage.addEventListener('pointerleave', clear)
  stage.addEventListener('scroll', clear, true)
  return () => {
    clear()
    stage.removeEventListener('pointermove', move)
    stage.removeEventListener('pointerleave', clear)
    stage.removeEventListener('scroll', clear, true)
  }
}

const pillStretch = new WeakMap<HTMLElement, Animation>()

/** 位置由 CSS 从当前帧接续，形变独立回落，避免让文字跟着缩放。 */
export function stretchSidebarPill(pill: HTMLElement, distance: number) {
  const previous = pillStretch.get(pill)
  const start = previous ? getComputedStyle(pill).scale || 'none' : 'none'
  previous?.cancel()
  pillStretch.delete(pill)
  if (!pill.animate || !distance || prefersReducedMotion()) return
  const stretch = Math.min(0.22, Math.abs(distance) / 900)
  const timing = durations()
  const settle =
    getComputedStyle(pill).getPropertyValue('--ease-out').trim() || EASE_FALLBACK['--ease-out']
  const animation = pill.animate(
    [
      { scale: start },
      { scale: '1 ' + (1 + stretch), offset: 0.38, easing: settle },
      { scale: '1 ' + (1 - stretch * 0.16), offset: 0.76, easing: settle },
      { scale: 'none' },
    ],
    {
      id: 'sidebar-stretch',
      duration: timing.enter + timing.press,
      easing: 'linear',
    },
  )
  pillStretch.set(pill, animation)
  animation.onfinish = () => {
    if (pillStretch.get(pill) === animation) pillStretch.delete(pill)
  }
}

// 侧栏按钮的选中状态由导航维护，图标反馈独立于页面是否变化。
const sidebarActions = new WeakMap<HTMLElement, Animation>()

/** 重播齿轮、下载箭头或最近游戏徽标，保留按钮的焦点与按压样式。 */
export function replaySidebarIcon(button: HTMLButtonElement): void {
  sidebarActions.get(button)?.cancel()
  if (button.disabled || prefersReducedMotion()) return
  const target = button.querySelector<HTMLElement | SVGElement>(
    '.sb-download-arrow, .sb-recent-emblem, .sb-settings svg, svg[data-icon=settings]',
  )
  if (!target?.animate) return
  const transforms = target.matches('.sb-download-arrow')
    ? ['none', 'translateY(-1.5px)', 'translateY(3px)', 'none']
    : target.matches('.sb-recent-emblem')
      ? ['none', 'scale(0.88)', 'scale(1.08)', 'none']
      : ['rotate(0deg)', 'rotate(360deg)']
  const easing =
    getComputedStyle(button).getPropertyValue('--ease-swift').trim() ||
    EASE_FALLBACK['--ease-swift']
  sidebarActions.set(
    button,
    target.animate(
      transforms.map((transform) => ({ transform })),
      {
        id: 'sidebar-action',
        duration: durations().drawer,
        easing,
      },
    ),
  )
}

const titleIconFrames = {
  dock: ['translateX(-3px) scaleX(0.88)', 'translateX(1px)'],
  undock: ['translateX(3px) scaleX(1.08)', 'translateX(-1px)'],
  terminal: ['translateY(-2px) scale(1.12)', 'translateY(1px) scale(0.96)'],
  account: ['translateY(-2px) scale(1.08)', 'translateY(0.5px) scale(0.98)'],
  moon: ['rotate(-24deg) scale(1.13)', 'rotate(6deg)'],
  sun: ['rotate(32deg) scale(1.16)', 'rotate(-6deg)'],
  minimize: ['translateY(3px) scaleX(0.78)', 'translateY(-1px)'],
  maximize: ['scale(1.24)', 'scale(0.94)'],
  restore: ['scale(0.78)', 'scale(1.06)'],
  close: ['rotate(58deg)', 'rotate(96deg)'],
}

/** 标题栏只移动图标，不改变按钮热区或等待窗口操作。 */
export function playTitleIcon(button: HTMLButtonElement): void {
  if (prefersReducedMotion()) return
  const action = button.dataset.action
  if (!action || !Object.hasOwn(titleIconFrames, action)) return
  const icon = button.querySelector<HTMLElement | SVGElement>(
    action === 'account'
      ? '.avatar'
      : action === 'moon' || action === 'sun'
        ? '.title-theme-icon-' + action
        : 'svg',
  )
  if (!icon?.animate) return
  for (const animation of icon.getAnimations()) {
    if (animation.id === 'title-icon') animation.cancel()
  }
  const [peak, rebound] = titleIconFrames[action as keyof typeof titleIconFrames]
  const easing =
    getComputedStyle(icon).getPropertyValue('--ease-swift').trim() || EASE_FALLBACK['--ease-swift']
  icon.animate(
    [
      { transform: 'none', easing },
      { transform: peak, offset: 0.4, easing },
      { transform: rebound, offset: 0.76, easing },
      { transform: action === 'close' ? 'rotate(90deg)' : 'none' },
    ],
    { id: 'title-icon', duration: durations().drawer },
  )
}

/** 换提示时只移动正文，保留卡片和进度条的位置。 */
export function playTipChange(card: HTMLElement): gsap.core.Tween | null {
  const text = card.querySelector<HTMLElement>('.home-tip-text')
  if (!text || prefersReducedMotion()) return null
  card
    .querySelector('button svg')
    ?.animate?.([{ transform: 'rotate(-180deg)' }, { transform: 'rotate(0)' }], {
      duration: durations().drawer,
      easing: getComputedStyle(card).getPropertyValue('--ease').trim() || EASE_FALLBACK['--ease'],
    })
  return playEnter(text, 'rise', { offsetY: 5 })
}

/** 设置分区悬停或点击时播放图标动作。系统减少动效或图标尚未挂载时跳过。 */
export function playSettingsIcon(button: HTMLButtonElement): void {
  const icon = button.querySelector<SVGSVGElement>('.settings-nav-icon, .gamepad-icon')
  if (!icon || prefersReducedMotion() || !icon.animate) return
  const animations = icon.getAnimations({ subtree: true })
  for (const animation of animations) animation.cancel()
  const style = getComputedStyle(icon)
  const duration = durationMs(style.getPropertyValue('--dur-settings-icon'), durations().drawer)
  const easing = style.getPropertyValue('--ease-swift').trim() || EASE_FALLBACK['--ease-swift']
  const play = (part: string, frames: Keyframe[], start = 0, length = 1, stagger = 0) => {
    const targets = part === 'icon' ? [icon] : icon.querySelectorAll('[data-part="' + part + '"]')
    targets.forEach((target, index) => {
      target.animate(
        frames.map((frame) => ({ easing, ...frame })),
        {
          duration: duration * length,
          delay: duration * (start + stagger * index),
          fill: 'backwards',
        },
      )
    })
  }
  switch (button.dataset.section) {
    case 'theme':
      play('brush', [
        { transform: 'none' },
        { transform: 'translate(1px, 2px) rotate(-7deg)', offset: 0.3 },
        { transform: 'translate(7px, -2px) rotate(5deg)', offset: 0.68 },
        { transform: 'none' },
      ])
      play(
        'ink',
        [{ transform: 'none' }, { transform: 'scaleX(1.4)' }, { transform: 'none' }],
        0.12,
        0.4,
      )
      play(
        'stroke',
        [
          { strokeDashoffset: 1, opacity: 0 },
          { strokeDashoffset: 0, opacity: 1, offset: 0.65 },
          { strokeDashoffset: 0, opacity: 0 },
        ],
        0.3,
        0.6,
      )
      break
    case 'launcher':
      // 在完全透明的两帧之间换边，避免火箭倒飞穿过图标。
      play('rocket', [
        { transform: 'none', opacity: 1 },
        { transform: 'translate(-2px, 2px)', opacity: 1, offset: 0.2, easing: 'linear' },
        { transform: 'translate(5px, -5px)', opacity: 1, offset: 0.38, easing: 'linear' },
        { transform: 'translate(13px, -13px)', opacity: 0, offset: 0.5 },
        { transform: 'translate(-11px, 11px)', opacity: 0, offset: 0.51 },
        { transform: 'none', opacity: 1 },
      ])
      play('exhaust', [{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], 0.12, 0.38)
      break
    case 'games':
      play('icon', [
        { transform: 'none' },
        { transform: 'translateY(-2px) rotate(-14deg)', offset: 0.3 },
        { transform: 'translateY(-1px) rotate(7deg)', offset: 0.65 },
        { transform: 'none' },
      ])
      play(
        'key',
        [
          { transform: 'scale(0.5)', opacity: 0 },
          { transform: 'scale(1.35)', opacity: 0.55 },
          { transform: 'scale(1)', opacity: 0 },
        ],
        0.06,
        0.46,
        0.33,
      )
      break
    case 'plugins':
      play(
        'right',
        [
          { transform: 'none' },
          { transform: 'translate(6px, -5px) rotate(22deg)' },
          { transform: 'none' },
        ],
        0,
        0.72,
      )
      play(
        'icon',
        [{ transform: 'none' }, { transform: 'scale(1.1)' }, { transform: 'none' }],
        0.68,
        0.29,
      )
      break
    case 'logs':
      play(
        'line',
        [
          { transform: 'scaleX(0)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        0,
        0.38,
        0.3,
      )
      break
    case 'saves':
      play('disk', [
        { transform: 'none' },
        { transform: 'translateY(-4px)', offset: 0.35 },
        { transform: 'translateY(1px)', offset: 0.7 },
        { transform: 'none' },
      ])
      break
    case 'dlc':
      play('flap', [
        { transform: 'none' },
        { transform: 'skewX(-14deg) scaleY(0.7)' },
        { transform: 'none' },
      ])
      break
    case 'mods':
      play('block', [
        { transform: 'none' },
        { transform: 'translate(2px, -2px) rotate(18deg)', offset: 0.4 },
        { transform: 'translate(-1px, 1px)', offset: 0.78 },
        { transform: 'none' },
      ])
      break
    case 'info':
    case 'about':
      play('stem', [{ transform: 'scaleY(0)' }, { transform: 'none' }], 0, 0.48)
      play(
        'dot',
        [
          { transform: 'translateY(-5px)', opacity: 0 },
          { transform: 'translateY(0) scale(1.2)', opacity: 1, offset: 0.52 },
          { transform: 'translateY(-1.5px)', opacity: 1, offset: 0.76 },
          { transform: 'none', opacity: 1 },
        ],
        0.48,
        0.5,
      )
      break
  }
}

/** 把 cubic-bezier(x1,y1,x2,y2) 解析成 CustomEase 接受的 SVG path */
export function cubicBezierToPath(value: string): string | null {
  const match =
    /^cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(
      value.trim(),
    )
  if (!match) return null
  const [, x1, y1, x2, y2] = match
  return `M0,0 C${x1},${y1} ${x2},${y2} 1,1`
}

let easeRegistered = false
const easeCache = new Map<string, string>()

/**
 * 按 tokens.css 的 --ease-* 变量名取 GSAP ease，返回注册好的 ease 名。
 *
 * 首帧把令牌的 cubic-bezier 值注册为具名 CustomEase，之后复用同名 ease，
 * 避免每条补间都新建曲线；CSS 未就绪时用 EASE_FALLBACK 的字面值。
 * 未知令牌回退 power2.out，并只注册一次插件。
 */
export function easeOf(token: string): string {
  if (!easeRegistered) {
    gsap.registerPlugin(CustomEase)
    easeRegistered = true
  }
  const cached = easeCache.get(token)
  if (cached) return cached

  let bezier = EASE_FALLBACK[token]
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
    if (raw) bezier = raw
  } catch {
    // getComputedStyle 缺席时沿用与令牌表一致的字面值
  }
  const path = bezier ? cubicBezierToPath(bezier) : null
  if (!path) return 'power2.out'

  const name = `ms${token.replace(/[^a-zA-Z0-9]/g, '')}`
  if (!gsap.parseEase(name)) {
    CustomEase.create(name, path)
  }
  easeCache.set(token, name)
  return name
}

const floatingExits = new Map<string, { node: HTMLElement; tween: gsap.core.Tween }>()

/** Radix 立即卸载交互层，退场只保留无焦点、无业务标识的画面。 */
export function showFloatingLayer(element: HTMLDivElement, kind: 'menu' | 'tooltip') {
  const previous = floatingExits.get(kind)
  previous?.tween.kill()
  previous?.node.remove()
  floatingExits.delete(kind)
  const enter = playEnter(element, kind)
  return () => {
    enter.kill()
    if (!element.isConnected || prefersReducedMotion()) return
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    // 副本不参与 Radix 的焦点管理、键盘导航和后续布局测量。
    const copy = element.cloneNode(true) as HTMLDivElement
    const style = getComputedStyle(element)
    copy.inert = true
    copy.setAttribute('aria-hidden', 'true')
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      for (const attribute of [
        'id',
        'role',
        'tabindex',
        'aria-controls',
        'aria-labelledby',
        'aria-describedby',
        'data-layout-key',
      ])
        node.removeAttribute(attribute)
    }
    copy.classList.add('floating-exit')
    Object.assign(copy.style, {
      position: 'fixed',
      left: rect.left + 'px',
      top: rect.top + 'px',
      width: rect.width + 'px',
      height: rect.height + 'px',
      maxHeight: 'none',
      minWidth: '0',
      maxWidth: 'none',
      margin: '0',
      transform: 'none',
      transformOrigin: style.transformOrigin,
      pointerEvents: 'none',
      opacity: style.opacity,
      zIndex: style.zIndex,
    })
    const scroll = element.scrollTop
    const optionScroll = element.querySelector('.ui-select-options')?.scrollTop
    queueMicrotask(() => {
      if (
        element.isConnected ||
        floatingExits.has(kind) ||
        prefersReducedMotion() ||
        document.querySelector(
          kind === 'menu' ? '.menu[role="menu"]' : '.tooltip:not(.floating-exit)',
        )
      )
        return
      document.body.append(copy)
      copy.scrollTop = scroll
      const options = copy.querySelector('.ui-select-options')
      if (options && optionScroll) options.scrollTop = optionScroll
      const tween = playExit(copy, kind === 'tooltip' ? 'fade' : 'menu', {
        onDone: () => {
          copy.remove()
          floatingExits.delete(kind)
        },
      })
      floatingExits.set(kind, { node: copy, tween })
    })
  }
}

/** 入场变体的时长与缓动由 tokens.css 提供。 */
type EnterVariant =
  | 'rise'
  | 'page'
  | 'homeAction'
  | 'gameTab'
  | 'settingsSlide'
  | 'view'
  | 'deal'
  | 'pop'
  | 'dialog'
  | 'menu'
  | 'item'
  | 'tooltip'
  | 'toast'
  | 'scrim'
  | 'drawer'

interface MotionPreset {
  from: gsap.TweenVars
  duration: number
  ease: string
}

function enterPreset(variant: EnterVariant, duration: Record<string, number>): MotionPreset {
  const slideUp = {
    from: { opacity: 0, y: 12 },
    duration: duration.enter,
    ease: easeOf('--ease'),
  }
  const table: Record<EnterVariant, MotionPreset> = {
    rise: { ...slideUp, from: { opacity: 0, y: 6 } },
    page: slideUp,
    gameTab: { ...slideUp, from: { x: 14, opacity: 0 } },
    settingsSlide: { ...slideUp, from: { y: 10 } },
    homeAction: {
      from: { opacity: 0, y: 14, scale: 0.96 },
      duration: duration.layout,
      ease: easeOf('--ease-swift'),
    },
    view: {
      from: { opacity: 0, y: 16 },
      duration: duration.layout,
      ease: easeOf('--ease-swift'),
    },
    drawer: {
      from: { xPercent: 100 },
      duration: duration.enter,
      ease: easeOf('--ease-out'),
    },
    deal: slideUp,
    pop: slideUp,
    dialog: {
      from: { opacity: 0, scale: 0.96, y: 4 },
      duration: duration.enter,
      ease: easeOf('--ease-swift'),
    },
    item: { ...slideUp, from: { opacity: 0 } },
    tooltip: {
      from: { opacity: 0, scale: 0.93 },
      duration: duration.fast,
      ease: easeOf('--ease-out'),
    },
    menu: {
      ...slideUp,
      from: { opacity: 0, scaleX: 0.76, scaleY: 0.4 },
      ease: easeOf('--ease-swift'),
    },
    toast: {
      from: { opacity: 0, y: 84, scale: 0.9 },
      duration: duration.toast,
      ease: easeOf('--ease-toast'),
    },
    // 原 scrim-in / fade-in：只淡入，110ms
    scrim: {
      from: { opacity: 0 },
      duration: duration.fast,
      ease: easeOf('--ease'),
    },
  }
  return table[variant]
}

/** 把 preset.from 里的键逐个补到终态（0 / 1），其余属性不碰 */
function settleVars(from: gsap.TweenVars): gsap.TweenVars {
  const to: gsap.TweenVars = { opacity: 1 }
  if (from.x !== undefined) to.x = 0
  if (from.xPercent !== undefined) to.xPercent = 0
  if (from.y !== undefined) to.y = 0
  if (from.scale !== undefined) to.scale = 1
  if (from.scaleX !== undefined) to.scaleX = 1
  if (from.scaleY !== undefined) to.scaleY = 1
  return to
}

type HorizontalMotion = 'gallerySlide' | 'newsPage' | 'newsCover'

// 两张封面在错开最远时交换层级，避免重叠处突然换图。
function dealNewsCover(
  el: HTMLElement,
  entering: boolean,
  direction: number,
  onDone?: () => void,
): gsap.core.Tween {
  const duration = seconds(durations().layout)
  const front = { x: 0, y: 0, rotation: 0, scale: 1, opacity: 1 }
  const back = { x: 0, y: -2, rotation: 0, scale: 0.82, opacity: 1 }
  gsap.set(el, { ...(entering ? back : front), zIndex: entering ? 1 : 2 })
  // 收起时上方没有正文留白，缩短抬升距离，避免封面被卡片边缘裁掉。
  const lift = el.closest('.steam-news')?.querySelector('.news-toggle[aria-expanded="true"]')
    ? 21
    : 8
  const offset = entering
    ? { x: direction * 9, y: -lift, rotation: direction * 14, scale: 0.92 }
    : { x: -direction * 8, y: 7, rotation: -direction * 11, scale: 0.88 }
  return gsap.to(el, {
    ease: 'none',
    keyframes: [
      { ...offset, duration: duration * 0.45, ease: easeOf('--ease-swift') },
      { zIndex: entering ? 2 : 1, duration: 0 },
      {
        ...(entering ? front : { ...back, opacity: 0 }),
        duration: duration * 0.55,
        ease: easeOf('--ease'),
      },
    ],
    onComplete: onDone,
  })
}

type DialogMorph = { origin: HTMLElement }

// 中途按 Esc 时沿用上一帧的进度，反向收回到按钮。
const morphProgress = new WeakMap<HTMLElement, { value: number }>()

// 最近游玩从启动栏上沿展开。保持文字原尺寸，箭头和列表共用同一进度。
function revealRecent(el: HTMLElement, toggle: HTMLElement, opening: boolean, done?: () => void) {
  const progress = morphProgress.get(el) ?? { value: opening ? 0 : 1 }
  el.style.removeProperty('height')
  const height = el.offsetHeight
  const timing = durations()
  const remaining = opening ? 1 - progress.value : progress.value
  function draw() {
    const p = progress.value
    toggle.style.setProperty('--recent-turn', String(1 - 2 * p))
    el.style.height = height * p + 'px'
    el.style.opacity = String(Math.min(1, p * 3))
    el.style.setProperty('--recent-progress', String(p))
  }
  morphProgress.set(el, progress)
  el.dataset.morphing = ''
  draw()
  return gsap.to(progress, {
    value: opening ? 1 : 0,
    duration: height
      ? seconds((opening ? timing.enter + timing.press : timing.enter) * Math.sqrt(remaining))
      : 0,
    ease: easeOf('--ease-swift'),
    onUpdate: draw,
    onComplete: () => {
      morphProgress.delete(el)
      delete el.dataset.morphing
      toggle.style.removeProperty('--recent-turn')
      el.style.removeProperty('--recent-progress')
      el.style.removeProperty('height')
      el.style.removeProperty('opacity')
      done?.()
    },
  })
}

function morphDialog(el: HTMLElement, origin: HTMLElement, opening: boolean, done?: () => void) {
  if (el.classList.contains('recent-popup')) return revealRecent(el, origin, opening, done)
  const progress = morphProgress.get(el) ?? { value: opening ? 0 : 1 }
  const button = origin.getBoundingClientRect()
  // 先移除上次补间的缩放，再测量浮层的布局位置。
  el.style.transform = ''
  el.style.borderRadius = ''
  const card = el.getBoundingClientRect()
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
  const originRadius = parseFloat(getComputedStyle(origin).borderTopLeftRadius) || 0
  const dx = button.left + button.width / 2 - (card.left + card.width / 2)
  const dy = button.top + button.height / 2 - (card.top + card.height / 2)
  const body = el.querySelector<HTMLElement>('.dialog-body')
  const canMorph =
    button.width && button.height && card.width && card.height && !prefersReducedMotion()

  function draw() {
    const remaining = 1 - progress.value
    const sx = 1 + (button.width / card.width - 1) * remaining
    const sy = 1 + (button.height / card.height - 1) * remaining
    const r = radius + (originRadius - radius) * remaining
    el.style.transform = `translate(${dx * remaining}px, ${dy * remaining}px) scale(${sx}, ${sy})`
    el.style.borderRadius = `${r / sx}px / ${r / sy}px`
  }

  if (canMorph) {
    morphProgress.set(el, progress)
    el.dataset.morphing = ''
    if (body) body.inert = true
    draw()
  }
  return gsap.to(progress, {
    value: opening ? 1 : 0,
    duration: canMorph
      ? seconds(durations().layout) * (opening ? 1 - progress.value : progress.value)
      : 0,
    ease: easeOf('--ease-swift'),
    onUpdate: canMorph ? draw : undefined,
    onComplete: () => {
      morphProgress.delete(el)
      if (opening) {
        delete el.dataset.morphing
        if (body) body.inert = false
        el.style.transform = ''
        el.style.borderRadius = ''
      }
      done?.()
    },
  })
}

/**
 * 挂载时淡入或向上滑入，播完清内联样式让 CSS hover 态接管。
 */
export function playEnter(
  el: HTMLElement,
  variant: EnterVariant | 'materialSheet' | DialogMorph | HorizontalMotion | 'disclosure' = 'rise',
  options: { delay?: number; offsetY?: number; direction?: number; resume?: boolean } = {},
): gsap.core.Tween {
  if (variant === 'materialSheet') return expandMaterialSheet(el)
  if (typeof variant === 'object') return morphDialog(el, variant.origin, true)
  if (variant === 'newsCover') return dealNewsCover(el, true, options.direction ?? 1)
  if (variant === 'newsPage' || variant === 'gallerySlide') {
    gsap.set(el, { xPercent: (options.direction ?? 1) * 100, opacity: 0 })
    return gsap.to(el, {
      xPercent: 0,
      opacity: 1,
      duration: seconds(durations().layout),
      ease: easeOf('--ease-swift'),
      clearProps: 'opacity,transform',
    })
  }
  if (variant === 'disclosure') {
    // 中途反向时沿用当前高度，结束后交还内容自适应布局。
    if (!el.style.height) gsap.set(el, { height: 0, opacity: 0 })
    return gsap.to(el, {
      height: 'auto',
      opacity: 1,
      duration: seconds(durations().layout),
      ease: easeOf('--ease-swift'),
      clearProps: 'height,opacity',
      overwrite: 'auto',
    })
  }
  const stopLayers = variant === 'menu' ? revealLayers(el, '[role^="menuitem"]', 5) : undefined
  const preset = enterPreset(variant, durations())
  const from = options.offsetY === undefined ? preset.from : { ...preset.from, y: options.offsetY }
  if (typeof from.x === 'number') from.x *= options.direction ?? 1
  if (!options.resume) gsap.set(el, { ...from })
  return gsap.to(el, {
    ...settleVars(from),
    onInterrupt: stopLayers,
    duration: seconds(preset.duration),
    delay: seconds(options.delay ?? 0),
    ease: preset.ease,
    // 只清本补间写过的属性：clearProps 传 'all' 会连元素自己的内联样式
    // （ModalDialog 的 width、牌面的 --i/--n 等）一起抹掉
    clearProps: variant === 'item' ? 'opacity' : 'opacity,transform',
  })
}

/** 状态标记独立描边，卸载时还原行内样式。 */
export function playToastMark(mark: HTMLElement): () => void {
  const path = mark.querySelector('path')
  if (!path || prefersReducedMotion()) return () => {}
  const d = durations()
  const pop = gsap.from(mark, {
    scale: 0.3,
    duration: seconds(d['toast-mark']),
    delay: seconds(d.press),
    ease: easeOf('--ease-toast-mark'),
    clearProps: 'transform',
  })
  const draw = gsap.from(path, {
    strokeDashoffset: 1,
    duration: seconds(d['toast-draw']),
    delay: seconds(d['toast-delay']),
    ease: easeOf('--ease'),
    clearProps: 'strokeDashoffset',
  })
  return () => {
    pop.revert()
    draw.revert()
  }
}

/** 拖动未过关闭阈值时，从手势结束帧恢复通知透明度。 */
export function restoreToastOpacity(card: HTMLElement) {
  const opacity = Number(card.style.opacity)
  card.style.removeProperty('opacity')
  if (!card.animate || prefersReducedMotion() || opacity >= 1) return
  return card.animate([{ opacity }, { opacity: 1 }], {
    duration: durations().base,
    easing:
      getComputedStyle(card).getPropertyValue('--ease-out').trim() || EASE_FALLBACK['--ease-out'],
  })
}

/** 阅读时间独立于界面倍速。 */
export function toastCountdown(
  bar: HTMLElement,
  remaining: number,
  total: number,
): Animation | undefined {
  if (prefersReducedMotion() || !bar.animate || !total) return
  return bar.animate([{ transform: `scaleX(${remaining / total})` }, { transform: 'scaleX(0)' }], {
    duration: remaining,
    fill: 'forwards',
  })
}

type ExitVariant = 'item' | 'toast' | 'drawer' | 'fade' | 'rise' | 'pop' | 'dialog' | 'menu'

/**
 * 出场补间：把元素补到目标态，onComplete 交给调用方卸载。
 * 调用后元素继续可见直到补间结束；真正卸载时机由调用方的 presence 相位决定。
 */
export function playExit(
  el: HTMLElement,
  variant: ExitVariant | DialogMorph | HorizontalMotion | 'disclosure' = 'pop',
  options: { onDone?: () => void; offsetY?: number; direction?: number; velocity?: number } = {},
): gsap.core.Tween {
  const duration = durations()
  if (variant === 'toast') {
    const direction = options.direction ?? 0
    const speed = Math.max(1.2, Math.abs(options.velocity ?? 0))
    const ms = direction
      ? Math.min(320, Math.max(160, 380 / speed)) / (Number(motionSpeed()) || 1)
      : duration['toast-exit']
    return gsap.to(el, {
      ...(direction ? { x: direction * 380, rotation: direction * 6 } : { y: 14, scale: 0.94 }),
      opacity: 0,
      duration: seconds(ms),
      ease: easeOf(direction ? '--ease-toast-swipe' : '--ease-toast-out'),
      overwrite: 'auto',
      onComplete: options.onDone,
    })
  }
  if (typeof variant === 'object') return morphDialog(el, variant.origin, false, options.onDone)
  if (variant === 'newsCover')
    return dealNewsCover(el, false, options.direction ?? 1, options.onDone)
  if (variant === 'newsPage' || variant === 'gallerySlide') {
    return gsap.to(el, {
      xPercent: -(options.direction ?? 1) * 100,
      opacity: 0,
      duration: seconds(duration.layout),
      ease: easeOf('--ease-swift'),
      onComplete: options.onDone,
    })
  }
  if (variant === 'disclosure') {
    return gsap.to(el, {
      height: 0,
      opacity: 0,
      duration: seconds(duration.layout),
      ease: easeOf('--ease-swift'),
      onComplete: options.onDone,
    })
  }
  const to: gsap.TweenVars = {
    item: { opacity: 0, scale: 0.96, y: 4 },
    drawer: { xPercent: 100 },
    fade: { opacity: 0 },
    rise: { opacity: 0, y: 10 },
    pop: { opacity: 0, y: 12 },
    dialog: { opacity: 0, scale: 0.98, y: 2 },
    menu: { opacity: 0, scaleX: 0.94, scaleY: 0.76 },
  }[variant]
  return gsap.to(el, {
    ...to,
    ...(options.offsetY === undefined ? {} : { y: options.offsetY }),
    duration: seconds(duration.fast),
    ease: easeOf('--ease'),
    onComplete: options.onDone,
  })
}

// 子层仅控制独立位移和透明度，父层保留自己的展开方向及缩放。
function revealLayers(root: HTMLElement, selector: string, limit: number) {
  if (prefersReducedMotion()) return
  const timing = durations()
  const easing =
    getComputedStyle(root).getPropertyValue('--ease-out').trim() || EASE_FALLBACK['--ease-out']
  const items = Array.from(root.querySelectorAll<HTMLElement>(selector))
  const animations: Animation[] = []
  const reverse = root.dataset.side === 'top'
  if (reverse) items.reverse()
  items.slice(0, 12).forEach((item, index) => {
    if (!item.animate) return
    const animation = item.animate(
      [
        { opacity: 0, translate: reverse ? '0 -5px' : '0 5px' },
        { opacity: 1, translate: '0 0' },
      ],
      {
        id: 'layer-enter',
        duration: timing.base,
        delay: timing.stagger * Math.min(index, limit),
        fill: 'backwards',
        easing,
      },
    )
    animations.push(animation)
  })
  return () => animations.forEach((animation) => animation.cancel())
}

/** 空态按图形、说明、操作依次显现，纯文本只执行一次入场。 */
export function revealEmpty(element: HTMLElement | null): (() => void) | undefined {
  if (!element || prefersReducedMotion()) return
  const layers = revealLayers(element, ':scope > *', 3)
  const tween = playEnter(element, 'rise')
  return () => {
    layers?.()
    tween.kill()
  }
}

/** 入场 hook：元素挂载后播一次入场；依赖数组默认空（一次性） */
export function useEnter<E extends HTMLElement>(
  variant: 'rise' | 'page' | 'homeAction' | 'deal' | 'pop' = 'rise',
  options: { delay?: number } = {},
): React.RefObject<E | null> {
  const ref = useRef<E | null>(null)
  // 首次绘制前设好起点，避免先显示终点再跳到下方。
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const tween = playEnter(el, variant, options)
    return () => {
      tween.kill()
    }
    // options/delay 变化不重播：入场语义是随挂载播一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return ref
}

/**
 * 常驻 DOM 的浮层出入场 hook：radix forceMount 下面板一直挂着，
 * 用 `hidden` 派生值控制显示，避免命令式改属性被 React 重渲染覆盖。
 *
 * - visible 翻 true：hidden=false 并播入场；
 * - visible 翻 false：播出场，补间结束后 hidden=true（此时才真正不可见）。
 */
export function useForceMountPresence(
  visible: boolean,
  enter: 'dialog' | 'pop' | 'scrim' | 'drawer' | 'disclosure' | 'menu',
  originRef?: React.RefObject<HTMLElement | null>,
): [hidden: boolean, elementRef: React.RefCallback<HTMLDivElement>] {
  const [hidden, setHidden] = useState(!visible)
  const [prevVisible, setPrevVisible] = useState(visible)
  const exiting = useRef<HTMLDivElement | null>(null)
  const elementRef = useRef<HTMLDivElement | null>(null)

  if (prevVisible !== visible) {
    setPrevVisible(visible)
    if (visible) setHidden(false)
  }

  // Portal 的节点可能在父组件 effect 之后挂载，入场由节点 ref 驱动。
  const attachElement = useCallback(
    (el: HTMLDivElement | null) => {
      elementRef.current = el
      if (!el || !visible) return
      const origin = originRef?.current
      const tween = playEnter(el, origin ? { origin } : enter, { resume: exiting.current === el })
      exiting.current = null
      return () => {
        tween.kill()
        elementRef.current = null
      }
    },
    [visible, enter, originRef],
  )

  // 出场：补间结束才置 hidden
  useLayoutEffect(() => {
    if (visible || hidden) return
    const el = elementRef.current
    const origin = originRef?.current
    if (el && (origin || enter === 'disclosure')) {
      const tween = playExit(el, origin ? { origin } : 'disclosure', {
        onDone: () => setHidden(true),
      })
      return () => {
        tween.kill()
      }
    }
    const duration = durations()
    const wait = prefersReducedMotion() ? 0 : duration.fast
    const tween = el ? playExit(el, enter === 'scrim' ? 'fade' : enter) : null
    exiting.current = el
    const timer = window.setTimeout(() => {
      exiting.current = null
      setHidden(true)
    }, wait)
    return () => {
      tween?.kill()
      window.clearTimeout(timer)
    }
  }, [visible, hidden, enter, originRef])

  return [hidden, attachElement]
}

/**
 * 条件渲染浮层的出入场 hook：配合「(visible || keeping) && (<div className="scrim">…)」，
 * visible 翻 false 时先保持挂载播完出场，再真正卸载 DOM。
 * scrim 与 dialog 两个元素各拿一个 ref，分别播补间。
 */
export function useInnerDialog(visible: boolean): {
  /** 出场期间为 true：DOM 保持挂载 */
  keeping: boolean
  scrimRef: React.RefObject<HTMLDivElement | null>
  dialogRef: React.RefObject<HTMLDivElement | null>
} {
  // 相位调整按 React 认可的「渲染期按 props 变化调整 state」：
  // 打开时立刻挂载，关闭时保持挂载让出场补间跑完，再由定时器翻回 false。
  // 不在 effect 体内同步 setState（react-hooks/set-state-in-effect），
  // 也不在渲染期读时钟（react-hooks/purity）。
  const [prevVisible, setPrevVisible] = useState(visible)
  const [keeping, setKeeping] = useState(visible)
  const scrimRef = useRef<HTMLDivElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const playedRef = useRef(false)

  if (prevVisible !== visible) {
    setPrevVisible(visible)
    if (visible) setKeeping(true)
  }

  // 出场：visible 翻 false 且 DOM 仍挂着时播补间，补间窗口结束后卸载
  useEffect(() => {
    if (visible || !keeping || !playedRef.current) return
    const duration = durations()
    const wait = prefersReducedMotion() ? 0 : duration.fast
    const scrim = scrimRef.current
    const dialog = dialogRef.current
    if (scrim) playExit(scrim, 'fade')
    if (dialog) playExit(dialog, 'dialog')
    const timer = window.setTimeout(() => setKeeping(false), wait)
    return () => window.clearTimeout(timer)
  }, [visible, keeping])

  // 挂载且 visible：播入场（playedRef 防 StrictMode 双调用重复补间）
  useEffect(() => {
    if (!visible || !keeping || playedRef.current) return
    playedRef.current = true
    const scrim = scrimRef.current
    const dialog = dialogRef.current
    if (scrim) playEnter(scrim, 'scrim')
    if (dialog) playEnter(dialog, 'dialog')
  })

  return { keeping, scrimRef, dialogRef }
}

// ---------- 布局补间 ----------

// 标题所在的容器可能正在裁剪或滚动。仅保留一行纯文本，按每帧实际位置跟随目标。
const movingTitles = new WeakMap<HTMLElement, { node: HTMLElement; tween: gsap.core.Tween }>()

function transferTitle(
  panel: HTMLElement,
  source: HTMLElement | null,
  swap: () => void,
  destination: () => HTMLElement | null,
): void {
  const previous = movingTitles.get(panel)
  const start = previous?.node ?? source
  const from = start?.getBoundingClientRect()
  const startSize =
    start &&
    parseFloat(getComputedStyle(start).fontSize) *
      (previous ? from!.width / (start.offsetWidth || from!.width || 1) : 1)
  previous?.tween.kill()
  swap()
  const target = destination()
  if (
    !target ||
    !source ||
    !from?.width ||
    !startSize ||
    !target.offsetWidth ||
    from.bottom <= 0 ||
    from.top >= innerHeight ||
    source.textContent !== target.textContent ||
    prefersReducedMotion()
  )
    return

  const style = getComputedStyle(target)
  const size = parseFloat(style.fontSize)
  if (!size) return
  const node = document.createElement('span')
  node.className = 'moving-title'
  node.textContent = target.textContent
  node.setAttribute('aria-hidden', 'true')
  Object.assign(node.style, {
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeight,
    color: style.color,
  })
  document.body.append(node)
  const opacity = [source.style.opacity, target.style.opacity]
  source.style.opacity = target.style.opacity = '0'
  const progress = { value: 0 }
  const mix = (a: number, b: number) => a + (b - a) * progress.value
  const draw = () => {
    const to = target.getBoundingClientRect()
    const scale = mix(startSize / size, 1)
    node.style.transform = `translate3d(${mix(from.left, to.left)}px,${mix(from.top, to.top)}px,0) scale(${scale})`
    node.style.width = mix(from.width, to.width) / scale + 'px'
    // 终点允许多行排版，最后一段交还真实标题。
    const reveal = Math.max(0, (progress.value - 0.75) * 4)
    node.style.opacity = String(1 - reveal)
    target.style.opacity = String(reveal)
  }
  const finish = () => {
    node.remove()
    source.style.opacity = opacity[0]
    target.style.opacity = opacity[1]
    movingTitles.delete(panel)
  }
  draw()
  const tween = gsap.to(progress, {
    value: 1,
    duration: seconds(durations().layout),
    ease: easeOf('--ease-swift'),
    onUpdate: () => {
      if (
        !panel.isConnected ||
        !target.isConnected ||
        target.textContent !== node.textContent ||
        target.closest('[hidden], [inert]') ||
        prefersReducedMotion()
      )
        tween.kill()
      else draw()
    },
    onComplete: finish,
    onInterrupt: finish,
  })
  movingTitles.set(panel, { node, tween })
}

/** 仅在快照期间标出详情来源。旧版 WebView 和减少动态效果模式直接切换。 */
export function transitionDetail(origin: HTMLElement, update: () => void): void {
  if (!document.startViewTransition || prefersReducedMotion()) {
    update()
    return
  }
  document.querySelector('[data-detail-origin]')?.removeAttribute('data-detail-origin')
  origin.dataset.detailOrigin = ''
  const closing = !!document.querySelector('.mods-detail')
  const transition = document.startViewTransition(() => flushSync(update))
  const cleanup = () => delete origin.dataset.detailOrigin
  void transition.ready.then(() => {
    cleanup()
    const root = document.documentElement
    if (!root.animate || prefersReducedMotion()) return
    const distance = closing ? [0, 32] : [32, 0]
    root.animate(
      distance.map((x) => ({ translate: x + 'px 0' })),
      {
        pseudoElement: closing
          ? '::view-transition-old(mod-panel)'
          : '::view-transition-new(mod-panel)',
        duration: closing ? durations().enter : durations().layout,
        easing: getComputedStyle(root).getPropertyValue('--ease-out').trim() || 'ease-out',
      },
    )
  }, cleanup)
}

const pendingModsExits = new WeakMap<HTMLElement, () => void>()

// 切换前保留原控件，连点时撤销上一次待提交的切换，避免旧回调覆盖新选择。
function exitModsContent(panel: HTMLElement, selector: string, update: () => void): void {
  pendingModsExits.get(panel)?.()
  const elements = Array.from(panel.querySelectorAll<HTMLElement>(selector))
  if (!elements.length || prefersReducedMotion()) {
    update()
    return
  }
  const restore = () => {
    pendingModsExits.delete(panel)
    gsap.set(elements, { clearProps: 'opacity,transform' })
  }
  const tweens = elements.map((el, index) => {
    gsap.killTweensOf(el, 'opacity,y')
    return playExit(el, el.matches('.page-title') ? 'fade' : 'rise', {
      onDone:
        index === elements.length - 1
          ? () => {
              restore()
              if (panel.isConnected) update()
            }
          : undefined,
    })
  })
  pendingModsExits.set(panel, () => {
    tweens.forEach((tween) => tween.kill())
    restore()
  })
}

const modsTools = '.mods-pack-actions > *, .mods-utilities > *, .workshop-tools > *'

/** 切换模组分区时保留标签焦点，只过渡操作区和筛选项。 */
export function transitionModsTab(
  panel: HTMLElement | null,
  change: 'none' | 'content' | 'tools',
  update: () => void,
): void {
  if (!panel || change !== 'tools' || prefersReducedMotion()) {
    if (panel) pendingModsExits.get(panel)?.()
    if (change !== 'none') update()
    return
  }
  exitModsContent(panel, modsTools + ', .mods-heading-copy .mods-pack', () => {
    flushSync(update)
    playStaggerEnter(panel, '.mods-heading-copy .mods-pack, .mods-pack-actions > *', 'rise')
    playStaggerEnter(panel, '.mods-utilities > *, .workshop-tools > *', 'rise')
  })
}

/** 只对视口内的工坊卡片逐行错开入场，恢复滚动位置后从可见首行计时。 */
export function playWorkshopRows(list: HTMLElement): () => void {
  const bounds = list.getBoundingClientRect()
  const cards = Array.from(list.querySelectorAll<HTMLElement>('article.workshop-card'))
  const visible = cards
    .map((card) => ({ card, rect: card.getBoundingClientRect() }))
    .filter(({ rect }) => rect.bottom > bounds.top && rect.top < bounds.bottom)
  const step = durations().stagger
  const rows = new Set<number>()
  const tweens = visible.map(({ card, rect }) => {
    rows.add(rect.top)
    return playEnter(card, 'page', { delay: step * Math.min(rows.size, 4) })
  })
  return () => {
    tweens.forEach((tween) => tween.kill())
    if (visible.length)
      gsap.set(
        visible.map(({ card }) => card),
        { clearProps: 'opacity,transform' },
      )
  }
}

const workshopFlights = new WeakMap<HTMLElement, { frame: HTMLElement; tween: gsap.core.Tween }>()

/** 只移动工坊封面。列表保持挂载，返回时等待滚动位置恢复后再测量卡片。 */
export function transitionWorkshop(
  trigger: HTMLElement | null | undefined,
  update: () => void,
): void {
  const panel = trigger?.closest<HTMLElement>('.mods-manager')
  const card = trigger?.querySelector<HTMLElement>('.workshop-preview')
  if (!panel || !card || prefersReducedMotion()) {
    update()
    return
  }

  const detail = panel.querySelector<HTMLElement>('.workshop-detail')
  const title = '.mods-heading-copy .page-title'
  const outgoing = detail
    ? '.workshop-path, .workshop-rating, .workshop-thumbnails, .workshop-acquire, .workshop-info, .workshop-copy, .workshop-community'
    : '.mods-toolbar'
  const swap = () => {
    const label = () => trigger?.querySelector<HTMLElement>('strong') ?? null
    const headingTitle = () => panel.querySelector<HTMLElement>('.workshop-detail-title h2')
    transferTitle(
      panel,
      detail ? headingTitle() : label(),
      () => moveWorkshopCover(panel, card, detail, update),
      detail ? label : headingTitle,
    )
    const heading = panel.querySelector<HTMLElement>(title)
    if (heading) playFadeIn(heading)
  }
  if (workshopFlights.has(panel) || movingTitles.has(panel)) swap()
  else exitModsContent(panel, title + ', ' + outgoing, swap)
}

function moveWorkshopCover(
  panel: HTMLElement,
  card: HTMLElement,
  detail: HTMLElement | null,
  update: () => void,
) {
  const detailCover = () => panel.querySelector<HTMLElement>('.workshop-cover .workshop-slide')
  const source = detail ? detailCover() : card
  const previous = workshopFlights.get(panel)
  const from = (previous?.frame ?? source)?.getBoundingClientRect()
  const interruptedWidth = previous?.frame.firstElementChild?.getBoundingClientRect().width
  previous?.tween.kill()

  // 复用已经解码的卡片图片，避免过渡途中截到详情图的加载占位。
  const image = card.querySelector('img')
  const cardScale = image ? parseFloat(getComputedStyle(image).scale) || 1 : 1
  const copy = image?.naturalWidth ? (image.cloneNode() as HTMLImageElement) : null
  flushSync(update)
  if (detail) {
    playStaggerEnter(panel, '.mods-tabs, .workshop-tools > *', 'rise')
    playStaggerEnter(panel, '.workshop:not([hidden])', 'fade')
  }
  const target = detail ? card : detailCover()
  if (!target || !copy || !image || !from?.width || !from.height) return
  if (!target.offsetWidth || !target.offsetHeight) return

  const frame = document.createElement('span')
  frame.className = 'workshop-preview workshop-flight'
  frame.setAttribute('aria-hidden', 'true')
  frame.append(copy)
  document.body.append(frame)
  const progress = { value: 0 }
  const ratio = image.naturalWidth / image.naturalHeight
  const start =
    interruptedWidth ??
    (detail
      ? Math.min(from.width, from.height * ratio)
      : Math.max(from.width, from.height * ratio) * cardScale)
  const mix = (a: number, b: number) => a + (b - a) * progress.value
  const draw = () => {
    // 卡片裁切铺满，详情等比完整显示。分别插值裁切框和图片，避免切换 object-fit 时跳变。
    // 详情响应可能改变标题行数，返回时工具栏也可能换行。
    const to = target.getBoundingClientRect()
    const end = detail
      ? Math.max(to.width, to.height * ratio)
      : Math.min(to.width, to.height * ratio)
    const width = mix(start, end)
    Object.assign(frame.style, {
      left: mix(from.left, to.left) + 'px',
      top: mix(from.top, to.top) + 'px',
      width: mix(from.width, to.width) + 'px',
      height: mix(from.height, to.height) + 'px',
    })
    copy.style.width = width + 'px'
    copy.style.height = width / ratio + 'px'
  }
  const finish = () => {
    frame.remove()
    target.style.visibility = ''
    workshopFlights.delete(panel)
  }
  target.style.visibility = 'hidden'
  draw()
  const tween = gsap.to(progress, {
    value: 1,
    duration: seconds(durations().layout),
    ease: easeOf('--ease-swift'),
    onUpdate: draw,
    onComplete: finish,
    onInterrupt: finish,
  })
  workshopFlights.set(panel, { frame, tween })
}

/** 首次布局直接落位。密集网格可限制位移，避免筛选时卡片跨过其他列。 */
export function useLayoutMotion(
  enabled: boolean,
  selector = ':scope > [data-layout-motion]',
  maxTravel = Infinity,
  animateItems = false,
): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const container = ref.current
    if (!container || !enabled || typeof ResizeObserver === 'undefined') {
      return
    }

    const sizes = new WeakMap<HTMLElement, { width: number; height: number }>()
    const exits = new Map<string, { layer: HTMLElement; tween: gsap.core.Tween }>()
    const entries = new Map<HTMLElement, gsap.core.Tween>()
    let initial = true
    const positions = new Map<
      HTMLElement,
      { x: number; y: number; tween?: gsap.core.Tween } | null
    >()
    const updatePositions = () => {
      // offset 坐标不受当前补间或主区缩放影响，始终指向实际布局位置。
      const offsets = new Map(
        Array.from([container, ...positions.keys()], (element) => {
          let x = 0
          let y = 0
          for (
            let node: Element | null = element;
            node instanceof HTMLElement;
            node = node.offsetParent
          ) {
            x += node.offsetLeft
            y += node.offsetTop
          }
          return [element, { x, y }]
        }),
      )
      const changes = Array.from(positions, ([element, previous]) => {
        const { x, y } = offsets.get(element)!
        if (animateItems)
          sizes.set(element, { width: element.offsetWidth, height: element.offsetHeight })
        // 嵌套内容只补间相对父卡片的位移，避免父子同时移动时位移叠加。
        for (let parent = element.parentElement; parent; parent = parent.parentElement) {
          const offset = offsets.get(parent)
          if (offset) return { element, previous, x: x - offset.x, y: y - offset.y }
          if (parent === container) break
        }
        return { element, previous, x, y }
      })

      const reduced = prefersReducedMotion()
      // 长列表只为跨过视口或靠近当前屏的行创建补间，屏外行仍提交最新位置。
      const skipped = new Set<HTMLElement>()
      if (animateItems && !reduced && changes.length > 32) {
        for (const { element, previous, y } of changes) {
          if (!previous || y === previous.y || previous.tween?.isActive()) continue
          const rect = element.getBoundingClientRect()
          const dy = previous.y - y
          if (
            Math.max(rect.bottom, rect.bottom + dy) < -innerHeight ||
            Math.min(rect.top, rect.top + dy) > innerHeight * 2
          )
            skipped.add(element)
        }
      }
      for (const { element, previous, x, y } of changes) {
        if (!previous || reduced || skipped.has(element)) {
          if (previous?.tween) {
            previous.tween.kill()
            gsap.set(element, { clearProps: 'transform' })
          }
          positions.set(element, { x, y })
          continue
        }
        if (x === previous.x && y === previous.y) continue

        // 连续缩放时从当前画面位置接续，避免回跳到上一段补间的起点。
        const offsetX = previous.x - x + Number(gsap.getProperty(element, 'x'))
        const offsetY = previous.y - y + Number(gsap.getProperty(element, 'y'))
        const timing = durations()
        // 小位移紧跟窗口，跨列位移预留减速时间。
        const distance = Math.hypot(offsetX, offsetY)
        const scale = distance > maxTravel ? maxTravel / distance : 1
        const duration = Math.min(timing.layout, timing.fast + (distance * scale) / 2)
        previous.tween?.kill()
        const tween = gsap.fromTo(
          element,
          { x: offsetX * scale, y: offsetY * scale },
          {
            x: 0,
            y: 0,
            duration: seconds(duration),
            ease: easeOf(duration <= timing.base ? '--ease-out' : '--ease-swift'),
            clearProps: 'transform',
          },
        )
        positions.set(element, { x, y, tween })
      }
    }

    const resize = new ResizeObserver(updatePositions)

    const syncChildren = () => {
      const animate = animateItems && !prefersReducedMotion()
      const removed = new Map<string, HTMLElement>()
      const added: HTMLElement[] = []
      // 跨分组时 React 会重新挂载行，用业务键交接旧位置和未走完的位移。
      const detached = new Map<string, { x: number; y: number }>()
      for (const [element, position] of positions) {
        if (container.contains(element)) continue
        const key = element.dataset.layoutKey
        if (key && position) {
          if (animate) removed.set(key, element)
          detached.set(key, {
            x: position.x + Number(gsap.getProperty(element, 'x')),
            y: position.y + Number(gsap.getProperty(element, 'y')),
          })
        }
        entries.get(element)?.kill()
        entries.delete(element)
        position?.tween?.kill()
        resize.unobserve(element)
        positions.delete(element)
      }
      container.querySelectorAll<HTMLElement>(selector).forEach((element) => {
        if (positions.has(element)) return
        const key = element.dataset.layoutKey
        if (key) {
          removed.delete(key)
          const exit = exits.get(key)
          if (exit) {
            exit.tween.kill()
            exit.layer.remove()
            exits.delete(key)
          }
          if (animate && !detached.has(key)) added.push(element)
        }
        positions.set(element, detached.get(key ?? '') ?? null)
        resize.observe(element)
      })
      updatePositions()
      if (!animate) {
        initial = false
        return
      }
      // 只为可见行创建短暂副本。跨组复用同一业务键时只移动，不重复出入场。
      const bounds = container.getBoundingClientRect()
      const visible = (row: HTMLElement, y: number) => {
        const top = bounds.top + y - container.scrollTop
        return top < innerHeight && top + (sizes.get(row)?.height ?? 0) >= Math.max(0, bounds.top)
      }
      for (const [key, element] of removed) {
        if (exits.size >= 8) break
        const { x, y } = detached.get(key)!
        if (!visible(element, y)) continue
        const layer = document.createElement('div')
        layer.className = 'item-exit'
        layer.inert = true
        layer.setAttribute('aria-hidden', 'true')
        layer.style.left = x + 'px'
        layer.style.top = y + 'px'
        layer.style.width = sizes.get(element)!.width + 'px'
        const copy = element.cloneNode(true) as HTMLElement
        copy.removeAttribute('data-layout-key')
        copy.removeAttribute('id')
        copy.removeAttribute('data-moving')
        copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
        copy.style.removeProperty('transform')
        layer.append(copy)
        container.append(layer)
        const tween = playExit(layer, 'item', {
          onDone: () => {
            layer.remove()
            exits.delete(key)
          },
        })
        exits.set(key, { layer, tween })
      }
      let index = 0
      for (const element of added) {
        const point = positions.get(element)
        if (!point || !visible(element, point.y) || index >= 16) continue
        const delay = initial ? durations().stagger * Math.min(index, 5) : 0
        index++
        const tween = playEnter(element, 'item', { delay })
        entries.set(element, tween)
        tween.eventCallback('onComplete', () => entries.delete(element))
      }
      initial = false
    }

    const children = new MutationObserver((records) => {
      const changed = records.some(({ target, addedNodes, removedNodes }) =>
        [...addedNodes, ...removedNodes].some(
          (node) =>
            node instanceof HTMLElement &&
            !node.classList.contains('item-exit') &&
            (target === container ||
              positions.has(node) ||
              node.matches(selector) ||
              node.querySelector(selector)),
        ),
      )
      if (changed) syncChildren()
    })
    children.observe(container, { childList: true, subtree: true })
    resize.observe(container)
    syncChildren()

    return () => {
      children.disconnect()
      resize.disconnect()
      for (const { layer, tween } of exits.values()) {
        tween.kill()
        layer.remove()
      }
      for (const [element, tween] of entries) {
        tween.kill()
        element.style.removeProperty('opacity')
      }
      for (const [element, position] of positions) {
        if (!position?.tween) continue
        position.tween.kill()
        gsap.set(element, { clearProps: 'transform' })
      }
    }
  }, [enabled, selector, maxTravel, animateItems])

  return ref
}

// ---------- 内容替换型补间 ----------

/**
 * 内容（图片 src、文本）替换后把元素从 from 淡入到 1，播完清内联 opacity。
 * 系统要求减少动效时只清内联属性、保留元素默认可见。
 */
export function playFadeIn(
  el: HTMLElement,
  from = 0,
  speed: 'base' | 'fast' = 'base',
): gsap.core.Tween {
  if (prefersReducedMotion()) return gsap.set(el, { clearProps: 'opacity' })
  gsap.set(el, { opacity: from })
  return gsap.to(el, {
    opacity: 1,
    duration: seconds(durations()[speed]),
    ease: easeOf('--ease'),
    clearProps: 'opacity',
  })
}

/**
 * 卡片忙碌态：启动中/安装中把卡片轻微缩小并压暗，恢复时反向回正。
 * busy 在真值变化时才补间，重复调用同态值不动；reduced-motion 下直接落到终态。
 * 用 filter 压暗而整体 opacity 保持 1，避免与卡内浮现条的透明度打架。
 */
export function playCardBusy(el: HTMLElement, busy: boolean): void {
  const vars = busy
    ? { scale: 0.96, filter: 'brightness(0.72)', duration: durations().base }
    : { scale: 1, filter: 'brightness(1)', duration: durations().base }
  if (prefersReducedMotion()) {
    gsap.set(el, { scale: vars.scale, filter: vars.filter })
    return
  }
  gsap.to(el, {
    ...vars,
    duration: seconds(vars.duration),
    ease: easeOf('--ease'),
    overwrite: 'auto',
    clearProps: 'transform',
  })
}

/** 新图覆盖旧图，遮罩只绘制一次。连切时保留当前混合画面，直到最后一层完全可见。 */
export function useBackdropLayers(
  url: string | null,
  gameBlur: number | null,
): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const stack = ref.current
    if (!stack || !url) return
    const image = document.createElement('div')
    image.className = 'backdrop-wallpaper'
    image.style.backgroundImage = `url("${url}")`
    let layer = image
    if (gameBlur !== null) {
      // 半透明官图与画布一起淡入，避免移除旧图时透出的颜色突变。底色不参与图片滤镜。
      image.style.setProperty('--wallpaper-blur', gameBlur + 'px')
      layer = document.createElement('div')
      layer.className = 'backdrop-game-layer'
      layer.append(image)
    }
    if (prefersReducedMotion()) {
      stack.replaceChildren(layer)
      return
    }
    stack.append(layer)
    const tween = gsap.fromTo(
      layer,
      { opacity: 0 },
      {
        opacity: 1,
        duration: seconds(gameBlur === null ? durations().base : durations().layout),
        ease: easeOf('--ease-swift'),
        clearProps: 'opacity',
        onComplete: () => {
          while (layer.previousElementSibling) layer.previousElementSibling.remove()
        },
      },
    )
    return () => {
      tween.kill()
    }
  }, [url, gameBlur])
  return ref
}

/**
 * 依赖值变化时对元素播一次补间；首次挂载与值未变化时都不播。
 * play 由调用方给出（playEnter / playFadeIn），返回 tween 供卸载时 kill。
 */
export function useChangeTween<E extends HTMLElement>(
  key: string | number | null,
  play: (el: E) => gsap.core.Tween | null,
): React.RefObject<E | null> {
  const ref = useRef<E | null>(null)
  const prev = useRef<string | number | null | undefined>(undefined)
  // play 每次渲染重建，但只在 key 变化的那一帧使用：layout effect 闭包拿到的
  // 就是该帧最新的 play，无需再存一份 ref（存了反而会在渲染期写 ref）。
  // 用 useLayoutEffect 让 gsap.set 的起始态在浏览器绘制前落下，避免换图时
  // 先以完全不透明闪一帧再从头淡入。
  useLayoutEffect(() => {
    if (prev.current === undefined) {
      prev.current = key
      return
    }
    if (prev.current === key) return
    prev.current = key
    const el = ref.current
    if (!el) return
    const tween = play(el)
    return () => {
      tween?.kill()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return ref
}

// ---------- 骨架呼吸 ----------

interface SkeletonRange {
  min: number
  max: number
  duration: number
}

function skeletonRange(): SkeletonRange {
  const fallback: SkeletonRange = { min: 0.45, max: 1, duration: 1100 }
  try {
    const style = getComputedStyle(document.documentElement)
    const read = (name: string, otherwise: number): number => {
      const raw = style.getPropertyValue(name).trim()
      if (!raw) return otherwise
      const value = Number.parseFloat(raw)
      return Number.isFinite(value) ? value : otherwise
    }
    return {
      min: read('--skeleton-min', fallback.min),
      max: read('--skeleton-max', fallback.max),
      duration: durationMs(style.getPropertyValue('--dur-skeleton'), fallback.duration),
    }
  } catch {
    return fallback
  }
}

/**
 * 让一组占位块整体做 opacity 呼吸（yoyo 无限循环）。
 * 系统要求减少动效时返回 null：main.css 的全局降级只压 CSS 动画，
 * GSAP 的无限 repeat 补间必须在这里跳过，否则会一直占用时间轴。
 */
export function playSkeletonPulse(el: HTMLElement): gsap.core.Tween | null {
  if (prefersReducedMotion()) return null
  const { min, max, duration } = skeletonRange()
  gsap.set(el, { opacity: min })
  return gsap.to(el, {
    opacity: max,
    duration: duration / 1000,
    ease: 'sine.inOut',
    yoyo: true,
    repeat: -1,
  })
}

/** 未知进度时让占轨道四分之一的短条往返，卸载时终止循环。 */
export function useLoadingBar(): React.RefObject<HTMLSpanElement | null> {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || prefersReducedMotion()) return
    const tween = gsap.to(el, {
      xPercent: 300,
      duration: durations().skeleton / 1000,
      ease: easeOf('--ease-swift'),
      repeat: -1,
      yoyo: true,
    })
    return () => {
      tween.kill()
    }
  }, [])
  return ref
}

/** 骨架挂载时开呼吸、卸载时 kill 并清内联 opacity；enabled=false 用于组内子块 */
export function useSkeletonPulse<E extends HTMLElement>(
  enabled = true,
  handoff = false,
): React.RefObject<E | null> {
  const ref = useRef<E | null>(null)
  useLayoutEffect(() => {
    const group = ref.current
    if (!group || !handoff) return
    return () => {
      const panel = group.parentElement
      if (!panel || prefersReducedMotion() || !group.offsetWidth) return
      // React 卸载前记录占位几何；提交完成后只淡入本次替换的新节点。
      const siblings = new Set(panel.children)
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = group
      queueMicrotask(() => {
        if (!panel.isConnected || group.isConnected || prefersReducedMotion()) return
        const next = Array.from(panel.children).filter(
          (node): node is HTMLElement =>
            node instanceof HTMLElement &&
            !siblings.has(node) &&
            !node.hidden &&
            !node.classList.contains('item-exit'),
        )
        if (!next.length) return
        const copy = group.cloneNode(true) as HTMLElement
        copy.inert = true
        copy.removeAttribute('aria-busy')
        copy.setAttribute('aria-hidden', 'true')
        copy.classList.add('skeleton-exit')
        Object.assign(copy.style, {
          left: offsetLeft + 'px',
          top: offsetTop + 'px',
          width: offsetWidth + 'px',
          height: offsetHeight + 'px',
        })
        panel.append(copy)
        playExit(copy, 'fade', { onDone: () => copy.remove() })
        let order = 0
        const step = durations().stagger
        for (const element of next.slice(0, 12)) {
          if (element.offsetTop > offsetTop + innerHeight) break
          if (
            !element.style.opacity &&
            !element.matches('[data-layout-key]') &&
            !gsap.isTweening(element)
          )
            playEnter(element, 'item', { delay: Math.min(order++, 4) * step })
        }
      })
    }
  }, [handoff])
  useEffect(() => {
    if (!enabled) return
    const el = ref.current
    if (!el) return
    const tween = playSkeletonPulse(el)
    return () => {
      tween?.kill()
      gsap.set(el, { clearProps: 'opacity' })
    }
  }, [enabled])
  return ref
}

/** 整周期平移保持波形连续，首屏提交时可随时停止。 */
export function useStartupWave(): React.RefObject<SVGPathElement | null> {
  const ref = useRef<SVGPathElement>(null)
  useLayoutEffect(() => {
    if (!ref.current || prefersReducedMotion()) return
    const tween = gsap.to(ref.current, {
      x: 24,
      duration: seconds(durations().skeleton),
      repeat: -1,
      ease: 'none',
    })
    return () => {
      tween.kill()
    }
  }, [])
  return ref
}

// ---------- 数字滚动 ----------

/**
 * 把数字从 from 补到 to，逐帧用 format() 生成整段文案写进 textContent。
 * 复数形态属于语言包，由调用方的 format 负责，动效层不解析文案。
 * 系统要求减少动效或 from===to 时只写一次终值。
 */
export function playCountUp(
  el: HTMLElement,
  from: number,
  to: number,
  format: (value: number) => string,
): gsap.core.Tween {
  if (prefersReducedMotion() || from === to) {
    el.textContent = format(to)
    return gsap.set(el, {})
  }
  const counter = { value: from }
  el.textContent = format(from)
  return gsap.to(counter, {
    value: to,
    duration: seconds(durations().enter * 1.5),
    ease: easeOf('--ease-out'),
    onUpdate() {
      const text = format(Math.round(counter.value))
      if (el.textContent !== text) el.textContent = text
    },
    onComplete() {
      el.textContent = format(to)
    },
  })
}

/** 计数元素：值变化时从旧值滚到新值，首次挂载直接显示终值 */
export function useCountUp(
  value: number,
  format: (value: number) => string,
): React.RefObject<HTMLSpanElement | null> {
  const ref = useRef<HTMLSpanElement | null>(null)
  const prev = useRef(value)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || prev.current === value) return
    if (!el.isConnected) {
      prev.current = value
      return
    }
    const tween = playCountUp(el, prev.current, value, (current) => {
      prev.current = current
      return format(current)
    })
    return () => {
      tween.kill()
    }
    // format 每次渲染重建，数字动画只跟 value 走（语言切换会整页重载）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  return ref
}

/** 按钮文案切换时，从当前显示宽度过渡至自然宽度。 */
export function useLabelWidth(state: string) {
  const ref = useRef<HTMLSpanElement>(null)
  const previous = useRef(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const width = el.offsetWidth
    const from = previous.current
    previous.current = width
    if (!from || !width || width === from || prefersReducedMotion()) return
    const tween = gsap.fromTo(
      el,
      { width: from, overflow: 'clip' },
      {
        width,
        duration: seconds(durations().base),
        ease: easeOf('--ease-out'),
        clearProps: 'width,overflow',
      },
    )
    return () => {
      previous.current = el.offsetWidth
      tween.kill()
      el.style.removeProperty('width')
      el.style.removeProperty('overflow')
    }
  }, [state])
  return ref
}

// ---------- 列表错落 ----------

/**
 * 容器内逐项错落入场：复用 enterPreset 的起始态与时长，逐项延迟 --stagger。
 * 返回全部 tween，调用方在卸载/重播时 kill。
 */
export function playStaggerEnter(
  container: HTMLElement,
  selector: string,
  variant: 'rise' | 'view' | 'homeAction' | 'deal' | 'fade' | 'soft-reveal' = 'deal',
  maxDelaySteps = 9,
): gsap.core.Tween[] {
  const duration = durations()
  const softReveal = variant === 'soft-reveal'
  const fadesInPlace = variant === 'fade' || softReveal
  if (fadesInPlace && prefersReducedMotion()) return []
  const preset = fadesInPlace
    ? {
        from: softReveal ? { opacity: 0, filter: 'blur(3px)' } : { opacity: 0 },
        duration: duration.enter,
        ease: easeOf('--ease'),
      }
    : enterPreset(variant, duration)
  const step = prefersReducedMotion() ? 0 : duration.stagger / 1000
  const all = Array.from(container.querySelectorAll<HTMLElement>(selector))
  // 长列表仅处理首屏和邻近一屏，先统一读取位置再写入动画。
  const items =
    all.length <= 32
      ? all
      : all.filter((item) => {
          const rect = item.getBoundingClientRect()
          return rect.bottom >= -window.innerHeight && rect.top <= window.innerHeight * 2
        })
  return items.map((item, index) => {
    gsap.set(item, { ...preset.from })
    return gsap.to(item, {
      ...settleVars(preset.from),
      ...(softReveal ? { filter: 'blur(0px)' } : {}),
      duration: seconds(preset.duration),
      delay: step * Math.min(index, maxDelaySteps),
      ease: preset.ease,
      clearProps: softReveal ? 'opacity,filter' : fadesInPlace ? 'opacity' : 'opacity,transform',
    })
  })
}

/** 按钮在首页挂载后才随游戏选择出现，独立于首页标题的首次入场。 */
export function useGameActions(
  game: string | null,
  hasMods: boolean,
): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const group = ref.current
    if (!game || !group || prefersReducedMotion()) return
    const context = gsap.context(() => {
      playEnter(group, 'homeAction')
      playStaggerEnter(group, 'button', 'fade')
    }, group)
    return () => context.revert()
  }, [game, hasMods])
  return ref
}

/** 分区按左侧菜单顺序入场。首次打开信息页时，统计与详情跟随标题出现。 */
export function useGamePanel(
  game: string | null,
  index: number,
): React.RefObject<HTMLDivElement | null> {
  const panel = useRef<HTMLDivElement>(null)
  const previous = useRef({ game, index })
  useLayoutEffect(() => {
    const prior = previous.current
    previous.current = { game, index }
    const el = panel.current
    if (!el || !game || index < 0 || prefersReducedMotion()) return

    const sameGame = prior.game === game && prior.index >= 0
    const steps = el.querySelectorAll<HTMLElement>(
      '.play-history > .preferences-heading, .game-metrics, .play-history > .game-info',
    )
    const tweens =
      !sameGame && steps.length
        ? Array.from(steps, (part, i) =>
            playEnter(part, 'rise', { delay: [0, 2, 3][i] * durations().stagger }),
          )
        : [playEnter(el, 'page', { offsetY: sameGame && index < prior.index ? -16 : 16 })]
    return () => {
      for (const tween of tweens) tween.progress(1).kill()
    }
  }, [game, index])
  return panel
}

/** 页签切换只移动内容区。数据晚于分区入场到达时，单独淡入一次。 */
export function useGameTabMotion(index: number | null): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  const previous = useRef(index)
  const interrupted = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const prior = previous.current
    previous.current = index
    const resume = interrupted.current === el
    interrupted.current = null
    if (!el || index === null || prior === index || prefersReducedMotion()) {
      if (el && resume) gsap.set(el, { clearProps: 'opacity,transform' })
      return
    }
    const panel = el.closest('.game-panel')
    if (prior === null && panel && gsap.isTweening(panel)) return
    const tween =
      prior === null
        ? playFadeIn(el)
        : playEnter(el, 'gameTab', { direction: index > prior ? 1 : -1, resume })
    return () => {
      // 同一滚动容器连续切页时从中间帧回稳，避免重复从全透明开始。
      if (tween.progress() < 1) interrupted.current = el
      tween.kill()
    }
  }, [index])
  return ref
}

// 首次打开时标题图可能晚于 React 提交。只等一小段时间，慢资源继续显示原占位。
function waitForHeading(parent: Element | null, selector: string) {
  if (!parent || parent.querySelector(selector)) return
  return new Promise<void>((resolve) => {
    const finish = () => {
      observer.disconnect()
      window.clearTimeout(timeout)
      resolve()
    }
    const observer = new MutationObserver(() => {
      if (parent.querySelector(selector)) finish()
    })
    const timeout = window.setTimeout(finish, Math.min(50, durations().fast))
    observer.observe(parent, { childList: true, subtree: true })
  })
}

/** 从当前侧栏边缘揭开游戏子页。 */
export function enterGamePage(update: () => void, settings = false): void {
  transitionGamePage(update, false, settings)
}

/** 返回游戏首页时，从右侧收回到当前侧栏。 */
export function exitGamePage(update: () => void): void {
  transitionGamePage(update, true)
}

function transitionGamePage(update: () => void, closing: boolean, settings = false): void {
  if (!document.startViewTransition || prefersReducedMotion()) {
    update()
    return
  }
  const frame = document.querySelector('.window')
  const edge = frame?.querySelector('.sidebar')?.getBoundingClientRect().right
  const transparent = frame?.getAttribute('data-background-kind') === 'none'
  if (!edge || !CSS.supports('selector(:active-view-transition-type(game-page))')) {
    document.startViewTransition(() => flushSync(update))
    return
  }

  const transition = document.startViewTransition({
    types: [
      'game-page',
      (closing ? frame?.querySelector('.game-settings-page') : settings)
        ? 'game-options'
        : 'game-management',
    ],
    update: () => flushSync(update),
  })
  void transition.ready.then(
    () => {
      const { fast, layout } = durations()
      const root = document.documentElement
      const easing =
        getComputedStyle(root).getPropertyValue('--ease-swift').trim() ||
        EASE_FALLBACK['--ease-swift']
      const rail = `inset(0 ${Math.max(0, innerWidth - edge)}px 0 0)`
      const content = `inset(0 0 0 ${edge}px)`
      const full = 'inset(0 0 0 0)'
      const hidden = 'inset(0 0 0 100%)'
      const duration = fast + layout
      const offset = (closing ? layout : fast) / duration
      const target = transparent ? 'game-window' : 'root'
      const oldPage = {
        duration,
        fill: 'forwards' as const,
        pseudoElement: `::view-transition-old(${target})`,
      }
      const newPage = { duration, pseudoElement: `::view-transition-new(${target})` }
      // 旧快照需保持裁切到交接结束。浏览器跳过过渡时也要回收留在根节点上的动画。
      const clips: Animation[] = []
      const animateClip = (frames: Keyframe[], options: KeyframeAnimationOptions) => {
        clips.push(root.animate(frames, options))
      }
      const release = () => clips.forEach((clip) => clip.cancel())
      void transition.finished.then(release, release)
      if (closing) {
        // 首页快照在上层，先从右边露出正文，再收回侧栏的剩余部分。
        animateClip(
          [{ clipPath: hidden, easing }, { clipPath: content, offset, easing }, { clipPath: full }],
          newPage,
        )
        if (transparent) {
          animateClip(
            [
              { clipPath: full, easing },
              { clipPath: rail, offset, easing },
              { clipPath: 'inset(0 100% 0 0)' },
            ],
            oldPage,
          )
        }
        return
      }
      // 透明页的两张快照共用一条裁切边界，侧栏也从左向右交接，避免双层底色。
      if (transparent) {
        animateClip(
          [{ clipPath: full, easing }, { clipPath: content, offset, easing }, { clipPath: hidden }],
          oldPage,
        )
      }
      animateClip(
        [
          {
            clipPath: transparent ? 'inset(0 100% 0 0)' : rail,
            opacity: transparent ? 1 : 0,
            easing,
          },
          { clipPath: rail, opacity: 1, offset, easing },
          { clipPath: full, opacity: 1 },
        ],
        newPage,
      )
    },
    () => {
      // 连续导航时浏览器会跳过上一张快照，页面更新仍由 update 完成。
    },
  )
}

// ---------- 首页入场 ----------

/** 首页可见后依次揭示品牌、文字和交互区，布局补间仍由外层容器管理。 */
export function useHomeEntrance(
  ref: React.RefObject<HTMLDivElement | null>,
  visible: boolean,
  game: string | null,
): void {
  useLayoutEffect(() => {
    const home = ref.current
    if (!visible || !home || prefersReducedMotion()) return

    const timing = durations()
    const step = seconds(timing.stagger)
    const context = gsap.context(() => {
      const timeline = gsap.timeline({
        defaults: {
          duration: seconds(timing.layout),
          ease: easeOf('--ease-swift'),
        },
      })
      // 首页布局补间写容器位置，这里只动画容器里的内容。
      const reveal = (selector: string, from: gsap.TweenVars, to: gsap.TweenVars, at: number) => {
        const items = home.querySelectorAll(selector)
        if (items.length) timeline.fromTo(items, { opacity: 0, ...from }, { opacity: 1, ...to }, at)
      }

      reveal(
        '.home-star',
        { scale: 0.78, y: 12 },
        { scale: 1, y: 0, clearProps: 'opacity,transform' },
        0,
      )
      reveal(
        '.home-mark > h1:not(.home-game-heading)',
        { y: 18, clipPath: 'inset(0 0 65% 0)' },
        { y: 0, clipPath: 'inset(0 0 0% 0)', clearProps: 'opacity,transform,clipPath' },
        step,
      )
      playStaggerEnter(
        home,
        '.home:not(.home-game) > .home-mark > .home-tagline, .home > .home-quote, .home-welcome > *, .home-links > .icon-btn, .home-recent, .home-tip > :is(.home-tip-head, .home-tip-text)',
        'homeAction',
      )
    }, home)
    return () => context.revert()
  }, [ref, visible, game])
}

// ---------- 外观切换 ----------

let materialTween: gsap.core.Tween | null = null

function expandMaterialSheet(origin: HTMLElement): gsap.core.Tween {
  const rect = origin.getBoundingClientRect()
  const style = getComputedStyle(origin)
  const panel = origin.closest('.settings-panel')!
  const cards = Array.from(panel.querySelectorAll<HTMLElement>(':scope > .set-group'))
  const cardRadius = parseFloat(getComputedStyle(cards[0]).borderTopLeftRadius) || 0
  const boxes = cards.map((card) => card.getBoundingClientRect())
  const bounds = boxes[0]
  const viewport = panel.closest('.settings-content')?.getBoundingClientRect()
  const top = Math.max(bounds.top, viewport?.top ?? 0)
  const bottom = Math.min(boxes[boxes.length - 1].bottom, viewport?.bottom ?? innerHeight)
  // 各卡片按同一个坐标系显示玻璃的局部，滚动裁切、圆角和卡片间隙由原布局保留。
  const sheets = cards.map((card, index) => {
    const box = boxes[index]
    const clip = document.createElement('div')
    clip.className = 'material-clip'
    clip.setAttribute('aria-hidden', 'true')
    const sheet = document.createElement('span')
    sheet.className = 'material-sheet'
    sheet.style.marginLeft = -(box.left + card.clientLeft) + 'px'
    sheet.style.marginTop = -(box.top + card.clientTop) + 'px'
    sheet.style.backgroundColor = style.backgroundColor
    sheet.style.backdropFilter = style.backdropFilter
    sheet.style.borderRadius = style.borderRadius
    clip.append(sheet)
    card.append(clip)
    return sheet
  })
  // 预览本身有不透明底色。起飞时前景副本越过预览边框，展开时交给文字下方的玻璃。
  const source = sheets[cards.findIndex((card) => card.contains(origin))]
  const lift = document.createElement('div')
  lift.className = 'material-clip material-lift'
  lift.setAttribute('aria-hidden', 'true')
  const front = source.cloneNode(false) as HTMLElement
  const liftedWidth = rect.width * 1.16
  const liftedLeft = Math.max(bounds.left, rect.right - liftedWidth - rect.width * 0.32)
  // 玻璃下沿移出预览区前完成交接，避免遮住材质名称。
  const liftedHeight = rect.height * 1.16
  const liftedTop = rect.top - rect.height * 0.32
  const liftedBottom = liftedTop + liftedHeight
  const fadeUntil = (rect.bottom - liftedBottom) / Math.max(1, bottom - liftedBottom)
  lift.append(front)
  source.parentElement!.after(lift)
  origin.style.visibility = 'hidden'
  const layers = [...sheets, front]
  gsap.set(layers, { left: rect.left, top: rect.top, width: rect.width, height: rect.height })

  function restore() {
    lift.remove()
    for (const sheet of sheets) sheet.parentElement?.remove()
    origin.style.removeProperty('visibility')
    origin.style.removeProperty('transform')
    materialTween = null
  }

  const duration = durations()
  // 先移开玻璃露出被遮住的圆，再铺满卡片，最后让真实材质接替临时玻璃。
  return gsap.to(layers, {
    ease: 'none',
    keyframes: [
      {
        left: liftedLeft,
        top: liftedTop,
        width: liftedWidth,
        height: liftedHeight,
        borderRadius: cardRadius,
        duration: seconds(duration.base),
        ease: easeOf('--ease-out'),
      },
      {
        left: bounds.left,
        top,
        width: bounds.width,
        height: bottom - top,
        borderRadius: cardRadius,
        duration: seconds(duration.layout),
        ease: easeOf('--ease-swift'),
        onUpdate(this: gsap.core.Tween) {
          lift.style.opacity = String(Math.max(0, 1 - this.ratio / fadeUntil))
        },
      },
      {
        borderRadius: 0,
        opacity: 0,
        duration: seconds(duration.base),
        ease: easeOf('--ease'),
      },
      {
        duration: seconds(duration.layout),
        ease: easeOf('--ease-swift'),
        onUpdate(this: gsap.core.Tween) {
          // 借预览框自身的裁切，从右下角滑入，和展开共用中断清理。
          const offset = 100 * (1 - this.ratio)
          origin.style.transform = `translate(${offset}%, ${offset}%)`
          origin.style.removeProperty('visibility')
        },
      },
    ],
    onComplete: restore,
    onInterrupt: restore,
  })
}

let themeRevealSequence = 0

/** 从触发控件位置展开新主题或材质，系统减少动效时立即更新。 */
export function revealAppearance(
  kind: 'theme' | 'material',
  origin: HTMLElement,
  update: () => void,
): void {
  materialTween?.kill()
  if (kind === 'material') {
    if (!prefersReducedMotion() && origin.closest('.settings-panel > .set-group')) {
      materialTween = playEnter(origin, 'materialSheet')
    }
    update()
    return
  }
  const sequence = ++themeRevealSequence
  if (
    prefersReducedMotion() ||
    !document.startViewTransition ||
    !CSS.supports('selector(:active-view-transition-type(appearance))')
  ) {
    update()
    return
  }

  const bounds = origin.getBoundingClientRect()
  const x = bounds.left + bounds.width / 2
  const y = bounds.top + bounds.height / 2
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
  // 只展开新快照的可见范围，避免连同卡片里的文字和控件一起拉伸。
  const clipPath = [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`]
  const transition = document.startViewTransition({
    types: ['appearance'],
    update: () => {
      if (sequence === themeRevealSequence) flushSync(update)
    },
  })
  void transition.ready.then(
    () => {
      if (sequence !== themeRevealSequence) return
      // 视图快照是浏览器伪元素，补间需要通过 Web Animations 指定目标。
      document.documentElement.animate(
        { clipPath },
        {
          duration: durations().layout,
          easing:
            getComputedStyle(document.documentElement).getPropertyValue('--ease-swift').trim() ||
            EASE_FALLBACK['--ease-swift'],
          pseudoElement: '::view-transition-new(root)',
        },
      )
    },
    () => {
      // 连续切换时浏览器会跳过尚未就绪的旧快照。
    },
  )
}

// ---------- 视图交叉淡入淡出 ----------

/**
 * 视图切换：旧视图整体淡出，补间结束后换成新视图并让舞台淡入上浮。
 *
 * 舞台是常驻 DOM 的独立容器，不复用 .main：.main 的 transform 由
 * resize-jelly.ts 占用，视图入场也写 transform 会互相 clearProps。
 * 连点导航时 kill 上一段补间，最终落到最后一次的 target。
 * 减少动效时即时切换，不播补间。
 */
export function useViewPresence<T extends string | object>(
  target: T,
  directionFor?: (from: T, to: T) => 1 | -1,
  hasCustomEntrance?: (view: T) => boolean,
  isCollection?: (view: T) => boolean,
): [displayed: T, leaving: boolean, stageRef: React.RefObject<HTMLDivElement | null>] {
  const [displayed, setDisplayed] = useState<T>(target)
  const stageRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const stopLight = attachCardLight(stage)
    const stopScroll = trackScrollEdges(document.body)
    return () => {
      stopLight()
      stopScroll()
    }
  }, [])
  const isTransitioning = useRef(false)
  const previousDisplayed = useRef(displayed)
  const direction = useRef<1 | -1 | undefined>(undefined)

  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    if (prefersReducedMotion()) {
      gsap.set(el, { clearProps: 'opacity,transform' })
      // 减少动效模式在绘制前提交目标页，避免出现旧页的一帧。
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDisplayed(target)
      isTransitioning.current = false
      return
    }
    if (target === displayed) {
      if (!isTransitioning.current) return
      // 新视图提交后才入场；撤销导航时从当前透明度恢复原视图。
      isTransitioning.current = false
      const hasSwapped = previousDisplayed.current !== displayed
      previousDisplayed.current = displayed
      if (hasSwapped && hasCustomEntrance?.(displayed)) {
        gsap.set(el, { clearProps: 'opacity,transform' })
        return
      }
      const tween = hasSwapped
        ? playEnter(el, 'view', { offsetY: direction.current && direction.current * 26 }).pause(0)
        : gsap.to(el, {
            opacity: 1,
            y: 0,
            duration: seconds(durations().base),
            ease: easeOf('--ease'),
            clearProps: 'opacity,transform',
          })
      // 先定位新视图的起始态，下一帧再计时，避免首轮布局占掉入场前段。
      const stopLayers = hasSwapped ? revealLayers(el, '[data-stage-layer]', 3) : undefined
      const frame = hasSwapped ? requestAnimationFrame(() => tween.play()) : null
      return () => {
        stopLayers?.()
        if (frame !== null) cancelAnimationFrame(frame)
        tween.kill()
      }
    }

    previousDisplayed.current = displayed
    isTransitioning.current = true
    direction.current = directionFor?.(displayed, target)
    const shareCover =
      (hasCustomEntrance?.(target) && el.querySelector('[data-selected-cover]')) ||
      (isCollection?.(target) && el.querySelector('.home-game .home-mark'))
    if (
      shareCover &&
      document.startViewTransition &&
      CSS.supports('selector(:active-view-transition-type(collection))')
    ) {
      // 复用舞台的提交点。导航被打断时丢弃旧快照的回调。
      let cancelled = false
      document.startViewTransition({
        types: ['collection'],
        update: () => {
          if (cancelled) return
          isTransitioning.current = false
          flushSync(() => setDisplayed(target))
          if (hasCustomEntrance?.(target)) return waitForHeading(el, '.home-game-heading')
        },
      })
      return () => {
        cancelled = true
      }
    }
    const tween = playExit(el, 'fade', {
      offsetY: direction.current && -direction.current * 12,
      onDone: () => setDisplayed(target),
    })
    return () => {
      tween.kill()
    }
  }, [target, displayed, directionFor, hasCustomEntrance, isCollection])

  return [displayed, displayed !== target, stageRef]
}

/** 翻页期间保留上一款游戏，连点时从当前可见高度接续。减少动态效果时直接替换。 */
export function useNewsTurn(expanded: boolean, page: number, ready = false, hasArticles = false) {
  const cardRef = useRef<HTMLElement | null>(null)
  // 骨架和资讯共用一次进场，数据到达、翻页和定时刷新时不重播。
  useLayoutEffect(() => {
    const card = cardRef.current
    if (!ready || !card || prefersReducedMotion()) return
    const context = gsap.context(() => {
      playEnter(card, 'homeAction')
    }, card)
    return () => context.revert()
  }, [ready])
  const [turn, setTurn] = useState<{ name: string; direction: number; height: number } | null>(null)
  function begin(name: string, step: number): void {
    if (cardRef.current) movingTitles.get(cardRef.current)?.tween.kill()
    if (prefersReducedMotion()) return
    const content = cardRef.current?.querySelector<HTMLElement>('.news-content')
    setTurn({
      name,
      direction: Math.sign(step),
      height: content?.getBoundingClientRect().height ?? 0,
    })
  }

  // 首次挂载时直接定位到记忆状态，后续切换沿用同一条轨道。
  const caption = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const track = cardRef.current?.querySelector<HTMLElement>('.news-track')
    const headline = track?.querySelector<HTMLElement>('.news-headline')
    const name = track?.querySelector<HTMLElement>('.news-name')
    if (!track || !headline || !name) return
    if (caption.current !== track) {
      caption.current = track
      gsap.set(track, { xPercent: expanded ? -100 : 0 })
      gsap.set(headline, { opacity: expanded ? 0 : 1 })
      gsap.set(name, { fontWeight: expanded ? 700 : 500 })
      return
    }
    const timing = durations()
    const duration = seconds(timing.layout)
    const slide = gsap.to(track, {
      xPercent: expanded ? -100 : 0,
      duration,
      ease: easeOf('--ease-swift'),
    })
    const fade = gsap.to(headline, {
      opacity: expanded ? 0 : 1,
      duration,
      ease: easeOf('--ease-swift'),
    })
    const delay = expanded ? Math.min(seconds(timing.fast), duration) : 0
    const weight = gsap.to(name, {
      fontWeight: expanded ? 700 : 500,
      delay,
      duration: duration - delay,
      ease: easeOf('--ease-swift'),
    })
    return () => {
      slide.kill()
      fade.kill()
      weight.kill()
    }
  }, [expanded, hasArticles])

  useLayoutEffect(() => {
    const marker = cardRef.current?.querySelector<HTMLElement>('.news-marker')
    if (!expanded || !marker) return
    const tween = gsap.to(marker, {
      xPercent: page * 100,
      duration: turn ? seconds(durations().layout) : 0,
      ease: easeOf('--ease-swift'),
    })
    return () => {
      tween.kill()
    }
  }, [expanded, page, turn])

  useLayoutEffect(() => {
    const card = cardRef.current
    const content = card?.querySelector<HTMLElement>('.news-content')
    if (!turn || !card) return
    const options = { direction: turn.direction }
    const parts = card.querySelectorAll<HTMLElement>(
      expanded
        ? '.news-cover > [data-news-motion], .news-name > [data-news-motion], .news-stage > [data-news-motion]'
        : '.news-cover > [data-news-motion], .news-headline > [data-news-motion]',
    )
    const tweens = Array.from(parts, (el) => {
      const variant = el.dataset.newsMotion === 'cover' ? 'newsCover' : 'newsPage'
      return el.hasAttribute('inert')
        ? playExit(el, variant, options)
        : playEnter(el, variant, options)
    })
    if (expanded && content) {
      // 中途收起时保留当前高度，让出场从这一帧继续。
      gsap.killTweensOf(content)
      gsap.set(content, { height: turn.height })
      tweens.push(playEnter(content, 'disclosure'))
    }
    // 封面、标题与高度共用布局时长，收起时由标题补间负责回收上一页。
    tweens.at(-1)?.eventCallback('onComplete', () => setTurn(null))
    return () => {
      tweens.forEach((tween) => tween.kill())
      // 收起会复用当前封面，打断换牌时须清除位移和临时层级。
      gsap.set(parts, { clearProps: 'transform,opacity,zIndex' })
    }
  }, [turn, expanded])

  function toggle(update: () => void): void {
    const card = cardRef.current
    const swap = () => {
      setTurn(null)
      update()
    }
    if (!card || prefersReducedMotion()) return swap()
    const summary = () => card.querySelector<HTMLElement>('.news-headline > :not([inert]) > span')
    const first = () =>
      card.querySelector<HTMLElement>(
        '.news-stage > :not([inert]) .news-line:first-child .news-details > span',
      )
    transferTitle(
      card,
      expanded ? first() : summary(),
      () => flushSync(swap),
      expanded ? summary : first,
    )
  }
  return { cardRef, previous: turn?.name, begin, toggle }
}

// ---------- 首页标题与副标题切换 ----------

// 首页卸载后保留最后显示的文字，返回同一内容时直接显示。
type HomeText = 'title' | 'tagline'
const lastShownHomeText: Partial<Record<HomeText, string>> = {}

function useHomeChars<E extends HTMLElement>(
  kind: HomeText,
  text: string,
  play: (element: HTMLElement) => gsap.core.Tween[],
  onDone?: () => void,
): React.RefObject<E | null> {
  const ref = useRef<E | null>(null)
  const animatedText = useRef<string | null>(null)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const lastShown = lastShownHomeText[kind]
    const changed = lastShown !== undefined && lastShown !== text
    lastShownHomeText[kind] = text
    // 没有完成回调时，同一次挂载可重播被 StrictMode 清理的补间。
    if (!onDone && !changed && animatedText.current !== text) return
    animatedText.current = text
    const context = gsap.context(() => {
      const lastTween = play(element).at(-1)
      if (!onDone) return
      if (lastTween && !prefersReducedMotion()) lastTween.eventCallback('onComplete', onDone)
      else onDone()
    }, element)
    return () => context.revert()
  }, [kind, text, play, onDone])

  return ref
}

/** 标题各字符同步上移，最后一个补间完成后可切换标题图。 */
export function playTitleChars(el: HTMLElement): gsap.core.Tween[] {
  return playStaggerEnter(el, '[data-char]', 'rise', 0)
}

/** 标题变更时逐字入场；游戏页传入完成回调，每次挂载都播放，播完后允许切换标题图。 */
export function useTitleChars(
  title: string,
  onDone?: () => void,
): React.RefObject<HTMLHeadingElement | null> {
  return useHomeChars<HTMLHeadingElement>('title', title, playTitleChars, onDone)
}

/**
 * 副标题逐字显现（打字机）：字符 span 从 autoAlpha 0 逐个弹出，占位预先留足，
 * 显现过程中无回流，下方内容不抖动。逐字微淡用 press 档（最短的现成令牌），
 * 字符间隔取 --stagger 或慢速模式的 --dur-press；隐藏的字符在显现后才可读。
 */
export function playTaglineChars(el: HTMLElement, isSlow = false): gsap.core.Tween[] {
  const duration = durations()
  const step = seconds(isSlow ? duration.press : duration.stagger)
  // 一言等页面入场结束后起笔，避免短句在淡入时已经打完。
  const startDelay = isSlow ? seconds(duration.enter) : 0
  const chars = Array.from(el.querySelectorAll<HTMLElement>('[data-char]'))
  return chars.map((char, index) => {
    gsap.set(char, { autoAlpha: 0 })
    return gsap.to(char, {
      autoAlpha: 1,
      duration: seconds(duration.press),
      delay: startDelay + step * index,
      ease: 'none',
      clearProps: 'opacity,visibility',
    })
  })
}

/** 副标题 hook：与上次在首页展示的文本不同才重播逐字显现（判定逻辑与 useTitleChars 相同） */
export function useTaglineChars(text: string): React.RefObject<HTMLParagraphElement | null> {
  return useHomeChars<HTMLParagraphElement>('tagline', text, playTaglineChars)
}

// ---------- 首页打字机 ----------

/**
 * 一言和小贴士的逐字显现，挂载或文案变更时播放。
 * 慢速模式在页面入场后开始，系统减少动态效果开启时跳过逐字延迟。
 */
export function useTypeChars(
  text: string,
  isSlow = false,
  onDone?: () => void,
): React.RefObject<HTMLParagraphElement | null> {
  const ref = useRef<HTMLParagraphElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const tweens = playTaglineChars(el, isSlow)
    const last = tweens.at(-1)
    if (onDone) {
      if (last && !prefersReducedMotion()) last.eventCallback('onComplete', onDone)
      else onDone()
    }
    return () => {
      tweens.forEach((tween) => tween.kill())
    }
  }, [text, isSlow, onDone])
  return ref
}

/** 欠阻尼弹簧的单位阶跃响应。用于入场和按压反馈。 */
function sliderSpring(t: number): number {
  if (t === 1) return 1
  return 1 - Math.exp(-8 * t) * (Math.cos(9 * t) + (8 / 9) * Math.sin(9 * t))
}

/** 按实际帧间隔求解阻尼弹簧，目标改变时保留上一帧速度。 */
export function advanceSlider(
  position: number,
  velocity: number,
  target: number,
  elapsedMs: number,
  pressMs: number,
) {
  const frequency = 5 / Math.max(1, pressMs)
  const decay = frequency * 0.59
  const omega = Math.sqrt(frequency ** 2 - decay ** 2)
  const offset = position - target
  const envelope = Math.exp(-decay * elapsedMs)
  const cos = Math.cos(omega * elapsedMs)
  const sin = Math.sin(omega * elapsedMs) / omega
  return {
    position: target + envelope * (offset * cos + (velocity + decay * offset) * sin),
    velocity: envelope * (velocity * cos - (frequency ** 2 * offset + decay * velocity) * sin),
  }
}

/** 指针按连续坐标驱动弹簧，整数档位只用于业务预览和最终落点。 */
export function useSliderMotion(percent: number) {
  const track = useRef<HTMLSpanElement>(null)
  const pointer = useRef<{ id: number; left: number; width: number } | null>(null)
  const frame = useRef<number | null>(null)
  const target = useRef(percent)
  const velocity = useRef(0)

  function follow(next: number): void {
    const el = track.current
    if (!el) return
    target.current = next
    if (prefersReducedMotion()) {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      velocity.current = 0
      el.style.setProperty('--progress', next + '%')
      return
    }
    if (frame.current !== null) return
    let previous = performance.now()
    let position = parseFloat(el.style.getPropertyValue('--progress')) || 0
    const press = durations().press
    function tick(now: number): void {
      const goal = target.current
      const state = advanceSlider(
        position,
        velocity.current,
        goal,
        Math.max(0, now - previous),
        press,
      )
      previous = now
      position = state.position
      velocity.current = state.velocity
      const done = Math.abs(position - goal) < 0.0001 && Math.abs(state.velocity) < 0.00001
      el?.style.setProperty('--progress', (done ? goal : position) + '%')
      frame.current = done ? null : requestAnimationFrame(tick)
      if (done) velocity.current = 0
    }
    frame.current = requestAnimationFrame(tick)
  }

  useLayoutEffect(() => {
    const el = track.current
    if (!el || pointer.current) return
    if (frame.current !== null) {
      target.current = percent
      return
    }
    const tween = gsap.to(el, {
      '--progress': percent + '%',
      ease: sliderSpring,
      duration: prefersReducedMotion()
        ? 0
        : (el.style.getPropertyValue('--progress') ? durations().layout : durations().drawer) /
          1000,
    })
    return () => {
      tween.kill()
    }
  }, [percent])

  useLayoutEffect(() => {
    const el = track.current
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      if (el) gsap.killTweensOf(el, '--grip,--squash')
    }
  }, [])

  function start(id: number, x: number): void {
    const el = track.current
    const rail = el?.firstElementChild?.getBoundingClientRect()
    if (!el || !rail?.width) return
    gsap.killTweensOf(el, '--progress')
    const center = rail.left + (rail.width * percent) / 100
    const radius = parseFloat(getComputedStyle(el).getPropertyValue('--thumb-size'))
    const offset = Math.abs(x - center) <= radius ? x - center : 0
    pointer.current = { id, left: rail.left + offset, width: rail.width }
    grip(true)
    move(id, x)
  }

  function move(id: number, x: number): void {
    const drag = pointer.current
    if (drag?.id === id) follow(Math.max(0, Math.min(100, ((x - drag.left) * 100) / drag.width)))
  }

  function release(finalPercent: number): void {
    if (!pointer.current) return
    pointer.current = null
    grip(false)
    follow(finalPercent)
  }

  function grip(pressed: boolean): void {
    if (!track.current) return
    if (prefersReducedMotion()) {
      gsap.killTweensOf(track.current, '--grip,--squash')
      track.current.style.removeProperty('--grip')
      track.current.style.removeProperty('--squash')
      return
    }
    gsap.to(track.current, {
      '--squash': pressed ? 0.94 : 1,
      '--grip': pressed ? 1.22 : 1,
      overwrite: 'auto',
      ease: sliderSpring,
      duration: (pressed ? durations().enter : durations().layout) / 1000,
    })
  }
  return { track, start, move, release }
}

/** 播放删除成功图标，完成后调用方关闭弹窗。动效关闭时立即返回。 */
export async function playDeleteMark(mark: SVGSVGElement | null): Promise<void> {
  if (!mark?.animate || prefersReducedMotion()) return
  const lid = mark.querySelector('[data-delete-lid]')
  const paper = mark.querySelector('[data-delete-paper]')
  const bin = mark.querySelector('[data-delete-bin]')
  if (!lid || !paper || !bin) return
  const options = { duration: durations()['delete-mark'], easing: 'linear' }
  const animations = [
    lid.animate(
      [
        { transform: 'rotate(0deg)', easing: 'cubic-bezier(.3, 1.3, .5, 1)' },
        { transform: 'rotate(-38deg)', offset: 0.22 },
        { transform: 'rotate(-38deg)', offset: 0.58, easing: 'ease-in' },
        { transform: 'rotate(7deg)', offset: 0.74 },
        { transform: 'rotate(0deg)', offset: 0.86 },
        { transform: 'rotate(0deg)' },
      ],
      options,
    ),
    paper.animate(
      [
        { opacity: 0, transform: 'translateY(-14px) rotate(-8deg)', offset: 0.14 },
        {
          opacity: 1,
          transform: 'translateY(-12px) rotate(-4deg)',
          offset: 0.26,
          easing: 'ease-in',
        },
        { opacity: 1, transform: 'translateY(10px)', offset: 0.58 },
        { opacity: 1, transform: 'translateY(14px)' },
      ],
      options,
    ),
    bin.animate(
      [
        { transform: 'none', offset: 0 },
        { transform: 'none', offset: 0.72 },
        { transform: 'scale(1.07, .9)', offset: 0.8 },
        { transform: 'scale(.97, 1.04)', offset: 0.9 },
        { transform: 'none', offset: 1 },
      ],
      options,
    ),
  ]
  // 切页移除节点时，动画取消也应释放等待中的删除流程。
  await Promise.allSettled(animations.map((animation) => animation.finished))
}

const dialogActionMotion = {
  save: { down: 'translateY(2px) scale(.88)', away: 'translateY(4px) scale(.72)' },
  install: { down: 'translateY(-3px)', away: 'translateY(6px) scale(.85)' },
  exit: { down: 'translateX(-2px)', away: 'translateX(12px)' },
  unlink: { down: 'rotate(-10deg) scale(1.06)', away: 'rotate(20deg) scale(.7)' },
}

/** 为已完成的弹窗操作播放图标反馈。动画禁用或弹窗已关闭时直接返回。 */
export async function playDialogAction(
  mark: HTMLSpanElement | null,
  action: keyof typeof dialogActionMotion,
): Promise<void> {
  if (!mark?.animate || prefersReducedMotion()) return
  const icon = mark.querySelector('[data-action-icon]')
  const done = mark.querySelector('[data-action-done]')
  if (!icon || !done) return
  const { down, away } = dialogActionMotion[action]
  const options = { duration: durations().drawer, fill: 'forwards' as const }
  const motions = [
    icon.animate(
      [
        { opacity: 1, transform: 'none', offset: 0 },
        { opacity: 1, transform: down, offset: 0.23, easing: 'ease-in' },
        { opacity: 0, transform: away, offset: 0.59 },
        { opacity: 0, transform: away, offset: 1 },
      ],
      options,
    ),
    done.animate(
      [
        { opacity: 0, transform: 'scale(.64)', offset: 0 },
        { opacity: 0, transform: 'scale(.64)', offset: 0.43, easing: 'ease-out' },
        { opacity: 1, transform: 'scale(1.12)', offset: 0.79 },
        { opacity: 1, transform: 'scale(1)', offset: 1 },
      ],
      options,
    ),
  ]
  await Promise.allSettled(motions.map((animation) => animation.finished))
}
