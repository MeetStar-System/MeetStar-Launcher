import gsap from 'gsap'
import { CustomEase } from 'gsap/CustomEase'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * 动效原语层：读取 tokens.css 的时长/缓动令牌，给 GSAP 提供统一的入场与出场。
 *
 * 约束：
 * - CSS 里保留 hover/press 等 micro-transition，GSAP 只管随挂载/卸载发生的生命周期动画；
 * - prefers-reduced-motion 下 main.css 的全局降级会把 CSS 动画压到 1ms，
 *   GSAP 不吃 CSS 降级，这里显式判断并把时长压到 0；
 * - 所有时长单位 ms（与令牌一致），GSAP 侧统一 /1000 转 s。
 */

let cachedDuration: Record<string, number> | null = null
let cachedReduceMotion: boolean | null = null

/** tokens.css 的 --dur-*，按 ms 取整；CSS 未就绪时回退到与令牌表一致的字面值 */
export function durations(): Record<string, number> {
  if (cachedDuration) return cachedDuration
  const fallback: Record<string, number> = {
    press: 80,
    fast: 110,
    base: 170,
    enter: 210,
    drawer: 460,
    stagger: 26,
    skeleton: 1100,
  }
  try {
    const style = getComputedStyle(document.documentElement)
    const read = (name: string): number => {
      const raw = style.getPropertyValue(`--dur-${name}`).trim()
      if (!raw.endsWith('ms')) return fallback[name] ?? 170
      const value = Number.parseFloat(raw)
      return Number.isFinite(value) ? value : (fallback[name] ?? 170)
    }
    cachedDuration = {
      press: read('press'),
      fast: read('fast'),
      base: read('base'),
      enter: read('enter'),
      drawer: read('drawer'),
      stagger: readStagger(fallback.stagger),
      skeleton: read('skeleton'),
    }
  } catch {
    cachedDuration = fallback
  }
  return cachedDuration
}

/** --stagger 不在 --dur-* 命名下，单独读；缺失时回退 26ms（与 tokens.css 一致） */
function readStagger(fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--stagger').trim()
  if (!raw.endsWith('ms')) return fallback
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : fallback
}

/** 系统要求减少动效时所有 GSAP 补间时长归零（对齐 main.css 的全局降级语义） */
export function prefersReducedMotion(): boolean {
  if (cachedReduceMotion !== null) return cachedReduceMotion
  try {
    cachedReduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    cachedReduceMotion = false
  }
  return cachedReduceMotion
}

function seconds(ms: number): number {
  return (prefersReducedMotion() ? 0 : ms) / 1000
}

/**
 * tokens.css 的 --ease-* 缓动名 → 该令牌的 cubic-bezier 字面值。
 * CSS 未就绪（单测、SSR）时回退到与 tokens.css 第 67-74 行一致的值，
 * 保证同一变体在 CSS 与 GSAP 两侧落到同一条曲线，而非 power/back 的视觉近似。
 */
const EASE_FALLBACK: Record<string, string> = {
  '--ease': 'cubic-bezier(0.2, 0.8, 0.3, 1)',
  '--ease-out': 'cubic-bezier(0.16, 1, 0.3, 1)',
  '--ease-spring': 'cubic-bezier(0.22, 1.18, 0.36, 1)',
  '--ease-overshoot': 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  '--ease-swift': 'cubic-bezier(0.45, 0, 0.15, 1)',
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

/** 入场变体 → 起始态、时长与缓动。数值逐条对齐原 CSS 关键帧，改动节奏就改 tokens.css */
type EnterVariant = 'rise' | 'deal' | 'pop' | 'menu' | 'toast' | 'scrim'

interface MotionPreset {
  from: gsap.TweenVars
  duration: number
  ease: string
}

function enterPreset(variant: EnterVariant, duration: Record<string, number>): MotionPreset {
  const table: Record<EnterVariant, MotionPreset> = {
    // 原 rise-in：上浮 6px，210ms
    rise: {
      from: { opacity: 0, y: 6 },
      duration: duration.enter,
      ease: easeOf('--ease-out'),
    },
    // 原 gf-deal：从牌堆方向发牌，210ms
    deal: {
      from: { opacity: 0, x: -16, y: 24, rotation: -7 },
      duration: duration.enter,
      ease: easeOf('--ease-overshoot'),
    },
    // 原 dialog-in：上浮 + 放大，弹簧过冲，460ms
    pop: {
      from: { opacity: 0, y: 16, scale: 0.94 },
      duration: duration.drawer,
      ease: easeOf('--ease-overshoot'),
    },
    // 原 menu-in：110ms 快速收进，不是对话框的 460ms
    menu: {
      from: { opacity: 0, scale: 0.98 },
      duration: duration.fast,
      ease: easeOf('--ease-out'),
    },
    // 原 snackbar-in：从下方 8px 浮起，170ms
    toast: {
      from: { opacity: 0, y: 8 },
      duration: duration.base,
      ease: easeOf('--ease-out'),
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
  if (from.y !== undefined) to.y = 0
  if (from.scale !== undefined) to.scale = 1
  if (from.rotation !== undefined) to.rotation = 0
  return to
}

/**
 * 挂载时播放入场：opacity 0→1 加位移/缩放，一次性。
 * 变体的起始态与时长对齐被替换掉的那批 @keyframes（见 enterPreset），
 * 播完清内联样式让 CSS hover 态接管。
 */
export function playEnter(
  el: HTMLElement,
  variant: EnterVariant = 'rise',
  options: { delay?: number } = {},
): gsap.core.Tween {
  const preset = enterPreset(variant, durations())
  gsap.set(el, { ...preset.from })
  return gsap.to(el, {
    ...settleVars(preset.from),
    duration: seconds(preset.duration),
    delay: seconds(options.delay ?? 0),
    ease: preset.ease,
    // 只清本补间写过的属性：clearProps 传 'all' 会连元素自己的内联样式
    // （ModalDialog 的 width、牌面的 --i/--n 等）一起抹掉
    clearProps: 'opacity,transform',
  })
}

/** 出场补间变体：fade=只淡出（遮罩）、rise=淡出下沉（牌排/提示条）、pop=淡出收缩、menu=快速收起 */
type ExitVariant = 'fade' | 'rise' | 'pop' | 'menu'

/**
 * 出场补间：把元素补到目标态，onComplete 交给调用方卸载。
 * 调用后元素继续可见直到补间结束；真正卸载时机由调用方的 presence 相位决定。
 */
export function playExit(
  el: HTMLElement,
  variant: ExitVariant = 'pop',
  options: { onDone?: () => void } = {},
): gsap.core.Tween {
  const duration = durations()
  const to: gsap.TweenVars = {
    fade: { opacity: 0 },
    rise: { opacity: 0, y: 10 },
    pop: { opacity: 0, y: 12, scale: 0.96 },
    menu: { opacity: 0, scale: 0.98 },
  }[variant]
  return gsap.to(el, {
    ...to,
    duration: seconds(duration.fast),
    ease: easeOf('--ease'),
    onComplete: options.onDone,
  })
}

/** 入场 hook：元素挂载后播一次入场；依赖数组默认空（一次性） */
export function useEnter<E extends HTMLElement>(
  variant: 'rise' | 'deal' | 'pop' = 'rise',
  options: { delay?: number } = {},
): React.RefObject<E | null> {
  const ref = useRef<E | null>(null)
  // 每次挂载新元素都重播（配合条件渲染的视图切换）；deps 空数组 + ref 复用
  useEffect(() => {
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
  enter: 'pop' | 'scrim',
): [hidden: boolean, elementRef: React.RefCallback<HTMLDivElement>] {
  const [hidden, setHidden] = useState(!visible)
  const [prevVisible, setPrevVisible] = useState(visible)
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
      const tween = playEnter(el, enter)
      return () => {
        tween.kill()
        elementRef.current = null
      }
    },
    [visible, enter],
  )

  // 出场：补间结束才置 hidden
  useEffect(() => {
    if (visible || hidden) return
    const el = elementRef.current
    const duration = durations()
    const wait = prefersReducedMotion() ? 0 : duration.fast
    const tween = el ? playExit(el, enter === 'scrim' ? 'fade' : 'pop') : null
    const timer = window.setTimeout(() => setHidden(true), wait)
    return () => {
      tween?.kill()
      window.clearTimeout(timer)
    }
  }, [visible, hidden, enter])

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
    if (dialog) playExit(dialog, 'pop')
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
    if (dialog) playEnter(dialog, 'pop')
  })

  return { keeping, scrimRef, dialogRef }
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
      duration: read('--dur-skeleton', fallback.duration),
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

/** 骨架挂载时开呼吸、卸载时 kill 并清内联 opacity；enabled=false 用于组内子块 */
export function useSkeletonPulse<E extends HTMLElement>(enabled = true): React.RefObject<E | null> {
  const ref = useRef<E | null>(null)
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
      el.textContent = format(Math.round(counter.value))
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
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const from = prev.current
    prev.current = value
    const tween = playCountUp(el, from, value, format)
    return () => {
      tween.kill()
    }
    // format 每次渲染重建，数字动画只跟 value 走（语言切换会整页重载）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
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
  variant: 'rise' | 'deal' = 'deal',
  maxDelaySteps = 9,
): gsap.core.Tween[] {
  const duration = durations()
  const preset = enterPreset(variant, duration)
  const step = prefersReducedMotion() ? 0 : duration.stagger / 1000
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector))
  return items.map((item, index) => {
    gsap.set(item, { ...preset.from })
    return gsap.to(item, {
      ...settleVars(preset.from),
      duration: seconds(preset.duration),
      delay: step * Math.min(index, maxDelaySteps),
      ease: preset.ease,
      clearProps: 'opacity,transform',
    })
  })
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
): [displayed: T, leaving: boolean, stageRef: React.RefObject<HTMLDivElement | null>] {
  const [displayed, setDisplayed] = useState<T>(target)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const isTransitioning = useRef(false)
  const previousDisplayed = useRef(displayed)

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
      if (!hasSwapped) gsap.set(el, { clearProps: 'transform' })
      const tween = hasSwapped
        ? playEnter(el, 'rise')
        : playFadeIn(el, Number(gsap.getProperty(el, 'opacity')))
      return () => {
        tween.kill()
      }
    }

    previousDisplayed.current = displayed
    isTransitioning.current = true
    const tween = playExit(el, 'fade', {
      onDone: () => setDisplayed(target),
    })
    return () => {
      tween.kill()
    }
  }, [target, displayed])

  return [displayed, displayed !== target, stageRef]
}

// ---------- 首页标题与副标题切换 ----------

/**
 * HomeMark 随视图切换整体重挂载，组件内 ref 记不住上一次的文本；
 * 用模块变量跨挂载保留「上次在首页展示的文本」：
 * 应用启动首挂载与文本未变的返回（如从设置页回首页）都跳过，只有切换游戏才播。
 *
 * StrictMode 会把每次挂载模拟成「effect → cleanup → effect」两轮：
 * 第一轮播放并更新文本记录，cleanup 杀掉补间，第二轮若按文本相等跳过，
 * 字符会永远停在 gsap.set 的隐藏态——所以用 lastPassPlayed 记住上一轮
 * 播过动画，同文本的第二轮照常重播（与 useInnerDialog 的 playedRef 同一问题）。
 */
let lastShownTitle: string | undefined
let lastTitlePassPlayed = false
let lastShownTagline: string | undefined
let lastTaglinePassPlayed = false

/**
 * 首页标题逐字符入场：按索引循环三式起始态（左入 / 上升 / 旋转），
 * 逐字延迟 --stagger。空格字符没有可见形变但仍占一个延迟位，
 * 保证后续字符的节拍与标题逐字对应。
 * 最长已知标题约 40 字符，级联全程约 1s，封顶会截断节奏，这里不设上限。
 */
export function playTitleChars(el: HTMLElement): gsap.core.Tween[] {
  const duration = durations()
  const step = prefersReducedMotion() ? 0 : duration.stagger / 1000
  const fromTable: gsap.TweenVars[] = [
    { opacity: 0, x: -16 },
    { opacity: 0, y: 14 },
    { opacity: 0, rotation: -90 },
  ]
  const chars = Array.from(el.querySelectorAll<HTMLElement>('[data-char]'))
  return chars.map((char, index) => {
    const from = fromTable[index % fromTable.length]
    gsap.set(char, { ...from, transformOrigin: '50% 60%' })
    return gsap.to(char, {
      ...settleVars(from),
      duration: seconds(duration.enter),
      delay: step * index,
      ease: easeOf('--ease-overshoot'),
      clearProps: 'opacity,transform',
    })
  })
}

/** 标题 hook：与上次在首页展示的标题不同才重播逐字入场（挂载即切换、常驻时值变化同理） */
export function useTitleChars(title: string): React.RefObject<HTMLHeadingElement | null> {
  const ref = useRef<HTMLHeadingElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const seen = lastShownTitle
    const changed = seen !== undefined && seen !== title
    // StrictMode 第二轮：文本与上一轮相同且上一轮播过，说明这轮补间被 cleanup 杀掉，需要重播
    const replay = !changed && seen === title && lastTitlePassPlayed
    lastShownTitle = title
    lastTitlePassPlayed = changed
    if (!changed && !replay) return
    const tweens = playTitleChars(el)
    return () => {
      tweens.forEach((tween) => tween.kill())
    }
  }, [title])
  return ref
}

/**
 * 副标题逐字显现（打字机）：字符 span 从 autoAlpha 0 逐个弹出，占位预先留足，
 * 显现过程中无回流，下方内容不抖动。逐字微淡用 press 档（最短的现成令牌），
 * 节奏仍走 --stagger；visibility 隐藏的字符不进无障碍树，显现后才可读。
 */
export function playTaglineChars(el: HTMLElement): gsap.core.Tween[] {
  const duration = durations()
  const step = prefersReducedMotion() ? 0 : duration.stagger / 1000
  const chars = Array.from(el.querySelectorAll<HTMLElement>('[data-char]'))
  return chars.map((char, index) => {
    gsap.set(char, { autoAlpha: 0 })
    return gsap.to(char, {
      autoAlpha: 1,
      duration: seconds(duration.press),
      delay: step * index,
      ease: 'none',
      clearProps: 'opacity,visibility',
    })
  })
}

/** 副标题 hook：与上次在首页展示的文本不同才重播逐字显现（判定逻辑与 useTitleChars 相同） */
export function useTaglineChars(text: string): React.RefObject<HTMLParagraphElement | null> {
  const ref = useRef<HTMLParagraphElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const seen = lastShownTagline
    const changed = seen !== undefined && seen !== text
    const replay = !changed && seen === text && lastTaglinePassPlayed
    lastShownTagline = text
    lastTaglinePassPlayed = changed
    if (!changed && !replay) return
    const tweens = playTaglineChars(el)
    return () => {
      tweens.forEach((tween) => tween.kill())
    }
  }, [text])
  return ref
}

// ---------- 小贴士打字机 ----------

/**
 * 小贴士文本的打字机：与 useTaglineChars 同一套逐字显现原语，挂载即播。
 * 重播靠调用方以 key 重挂载驱动，无跨挂载状态——挂载即换新文案，
 * 「上次文本」没有可比对象，StrictMode 双挂载下两轮都重播同一文本，语义一致。
 */
export function useTypeChars(text: string): React.RefObject<HTMLParagraphElement | null> {
  const ref = useRef<HTMLParagraphElement | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const tweens = playTaglineChars(el)
    return () => {
      tweens.forEach((tween) => tween.kill())
    }
  }, [text])
  return ref
}
