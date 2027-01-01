import gsap from 'gsap'
import { prefersReducedMotion, motionSpeed } from '../motion'

/**
 * 窗口尺寸变化后的果冻回弹。
 *
 * 宽高没有可过渡的属性：窗口一拖，布局在同一帧就重排到新尺寸，CSS 过渡接不住。
 * 所以只能在尺寸停稳之后补一段形变。本模块拆成两层：
 * `resizeJellyAmplitude` 把尺寸净增量换算成两轴形变量（纯函数，可单测），
 * `attachResizeJelly` 观察窗口尺寸、停稳后用 GSAP 播放。
 *
 * 首个相位就把盒子放大到峰值，之后越过零点（缩放比短暂小于 1）再收回 1。
 * 起点写 1 而不是「变化前的比例」，是为了不在动画首帧把盒子缩到小于新尺寸——
 * 那会在右缘与底缘露出底下的画布，拖动结束的一瞬间看起来像闪了一下。
 * 越零那一帧的收窄幅度是峰值的 26%，最低约 0.997，幅度落在 `.main` 的内边距里。
 *
 * 形变原点由 CSS 的 `transform-origin` 给出（`main.css` 的 `.main` 取左上角），
 * 这里不覆盖它。
 */

/** 单轴最大位移：上限取 8px，正好落在 .main 的 26px 内边距里，向外弹时切不到内容 */
const MAX_POP_PX = 8
/** 位移随增量增长的比例：32px 的增量就到顶 */
const POP_RATIO = 0.25
/** 单轴最大形变比例：小容器上 8px 已经超过 1%，用比例兜一层 */
const MAX_SCALE = 0.012
/** 小于这个像素量的变化不弹：滚动条出现、亚像素重排都会改尺寸 */
const MIN_DELTA_PX = 8
/** 尺寸停稳后再弹：拖动期间每帧都在变，跟着弹等于持续抖动 */
const SETTLE_MS = 110
/** 整段回弹时长；介于 --dur-enter 与 --dur-drawer 之间，够看出余震又不拖尾 */
export const JELLY_MS = 380
/** 副轴反向收窄的比例：主轴拉长时另一轴略变薄，观感上体积才守恒 */
export const CROSS_AXIS = 0.5
/** 四个相位的落点（占整段的比例）：弹到峰值、越过零点、小幅回正、归位 */
export const PHASES = [0.34, 0.62, 0.82, 1]
/** 各相位相对峰值的系数：正数向外、负数向内；首相位到峰值、末相位归零 */
export const PHASE_SCALE = [1, -0.26, 0.1, 0]

export interface JellyAmplitude {
  /** X 轴形变量：0.006 表示峰值放大 0.6% */
  x: number
  /** Y 轴形变量：主轴为正时副轴取负，观感上体积守恒 */
  y: number
}

/**
 * 把一次尺寸变化换算成两轴形变量。
 *
 * 变化量低于 `MIN_DELTA_PX`、或容器尺寸无效时返回 `null`，调用方据此跳过动画。
 * 形变量只取决于增量大小：放大与缩小都播同一段「先外扩再收回」，
 * 缩小时的回弹同样从静止位置向外弹一次。
 */
export function resizeJellyAmplitude(
  deltaWidth: number,
  deltaHeight: number,
  width: number,
  height: number,
): JellyAmplitude | null {
  if (!(width > 0) || !(height > 0)) return null

  // 主导轴按绝对增量挑，不能按相对形变挑：两轴都封顶 8px 时，矮的那条轴
  // 相对比例天然更大，最大化窗口（宽 +800、高 +80）就会变成纵向主导——
  // 眼睛看到的是一列内容变胖，而真正被拖动的是右缘。
  const horizontalLeads = Math.abs(deltaWidth) >= Math.abs(deltaHeight)
  const lead = horizontalLeads ? axisScale(deltaWidth, width) : axisScale(deltaHeight, height)
  if (lead <= 0) return null

  const cross = -lead * CROSS_AXIS
  return horizontalLeads ? { x: lead, y: cross } : { x: cross, y: lead }
}

/** 单轴形变：位移先按增量爬坡、再按绝对像素与相对比例两级封顶。 */
function axisScale(delta: number, size: number): number {
  const magnitude = Math.abs(delta)
  if (magnitude < MIN_DELTA_PX) return 0
  const popPx = Math.min(magnitude * POP_RATIO, MAX_POP_PX)
  return Math.min(popPx / size, MAX_SCALE)
}

/**
 * 按给定的两轴幅度播一次四相位回弹，返回补间。
 * 窗口尺寸变化与牌夹摊开/收起共用同一组相位，避免两处节奏各写一份常数。
 * 上一段未播完时由调用方 kill，否则新尺寸的形变会叠加。
 */
export function playJelly(element: HTMLElement, amplitude: JellyAmplitude): gsap.core.Timeline {
  const line = gsap.timeline({
    onComplete() {
      // 清掉内联 transform：留着会让后续任何 transform 过渡都从 1 以外的值起步
      gsap.set(element, { clearProps: 'transform' })
    },
  })
  let previous = 0
  PHASES.forEach((phase, index) => {
    line.to(element, {
      scaleX: 1 + amplitude.x * PHASE_SCALE[index],
      scaleY: 1 + amplitude.y * PHASE_SCALE[index],
      duration: ((phase - previous) * JELLY_MS) / (1000 * Number(motionSpeed())),
      ease: index === 0 ? 'power2.out' : 'sine.inOut',
    })
    previous = phase
  })
  return line
}

/**
 * 观察窗口尺寸，停稳后在主区播放一次回弹，返回取消函数。
 *
 * 根元素铺满窗口。主区内容盒会随页面内边距和滚动条变化，
 * 直接观察主区会在切换页面时误触发缩放。
 *
 * 系统要求减少动效时整段跳过：`main.css` 的降级规则只压 CSS 动画与过渡，
 * GSAP 的补间不受它管，判断统一走 `motion.ts` 的 `prefersReducedMotion`。
 */
export function attachResizeJelly(element: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof gsap.timeline !== 'function') {
    return () => {}
  }

  /** 上一次播放时的尺寸，用来算跨整段拖动的净增量 */
  let baseline: { width: number; height: number } | null = null
  /** 最近一次观察到的尺寸 */
  let latest: { width: number; height: number } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let timeline: gsap.core.Timeline | null = null

  function cancelTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function play() {
    timer = undefined
    const from = baseline
    const to = latest
    if (!from || !to) return
    baseline = to
    if (prefersReducedMotion()) {
      if (timeline) {
        timeline.kill()
        timeline = null
        gsap.set(element, { clearProps: 'transform' })
      }
      return
    }

    const amplitude = resizeJellyAmplitude(
      to.width - from.width,
      to.height - from.height,
      to.width,
      to.height,
    )
    if (!amplitude) return

    // 上一段还没播完就打断：留着会与新尺寸的形变叠加，画面被拉两次
    timeline?.kill()
    // 大幅双轴收缩时先向内缓冲，和最大化的外扩方向对应。小幅拖边沿用原手感。
    const restoring =
      from.width - to.width > to.width * 0.15 && from.height - to.height > to.height * 0.15
    timeline = playJelly(element, restoring ? { x: -amplitude.x, y: -amplitude.y } : amplitude)
  }

  const observer = new ResizeObserver((entries) => {
    const box = entries[entries.length - 1]
    if (!box) return
    latest = { width: box.contentRect.width, height: box.contentRect.height }

    // 首次回调只把当前尺寸记成基准，不弹：页面打开时不该自己晃一下
    if (!baseline) {
      baseline = latest
      return
    }

    cancelTimer()
    timer = setTimeout(play, SETTLE_MS)
  })
  observer.observe(document.documentElement)

  return () => {
    cancelTimer()
    observer.disconnect()
    timeline?.kill()
    timeline = null
    // kill 只是停住补间，内联 transform 会留在当前那一帧上；卸载时清掉，
    // 否则元素留在半途的缩放比例上（比如刚好停在 1.006）
    gsap.set(element, { clearProps: 'transform' })
  }
}
