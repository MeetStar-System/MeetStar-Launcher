import { useSkeletonPulse } from '../../motion'

/** 骨架块尺寸档位；不同视图的占位形状都从这几档挑，避免各写一套宽高 */
export type SkeletonShape = 'text' | 'title' | 'line' | 'block' | 'card' | 'circle'

interface SkeletonProps {
  /** 形状；具体宽高由 ui.css 的 .skeleton--* 给出 */
  shape?: SkeletonShape
  /** 覆盖默认宽度（CSS 长度） */
  width?: string
  /** 覆盖默认高度（CSS 长度） */
  height?: string
  /** 为 false 时由外层 SkeletonGroup 统一呼吸，本块不另起时间轴 */
  pulse?: boolean
  className?: string
}

/** 单个占位块：纯色 + opacity 呼吸，不用渐变扫光（AGENTS.md 第 10 节） */
export function Skeleton({
  shape = 'line',
  width,
  height,
  pulse = true,
  className = '',
}: SkeletonProps) {
  const pulseRef = useSkeletonPulse<HTMLSpanElement>(pulse)
  const style: React.CSSProperties = {}
  if (width) style.width = width
  if (height) style.height = height
  return (
    <span
      ref={pulseRef}
      aria-hidden="true"
      className={`skeleton skeleton--${shape}${className ? ` ${className}` : ''}`}
      style={style}
    />
  )
}

interface SkeletonGroupProps {
  /** 仅用于整组被正文替换且父容器常驻的场景。 */
  handoff?: boolean
  /** 组内的块数，或每块的形状清单 */
  shapes: SkeletonShape[] | number
  className?: string
  /** 覆盖组的 busy 标记；嵌套在外层 busy 容器时由调用方关闭，避免屏幕阅读器重复播报 */
  'aria-busy'?: 'true' | 'false'
}

/**
 * 一组占位块：整组共用一个 opacity 呼吸补间，避免每块各跑一条时间轴。
 * 组本身带 aria-busy，屏幕阅读器把「读取中…」这类文案留给外层容器。
 */
export function SkeletonGroup({
  shapes,
  handoff = false,
  className = '',
  'aria-busy': ariaBusy,
}: SkeletonGroupProps) {
  const pulseRef = useSkeletonPulse<HTMLDivElement>(true, handoff)
  const list =
    typeof shapes === 'number'
      ? Array.from({ length: shapes }, () => 'line' as SkeletonShape)
      : shapes
  return (
    <div
      ref={pulseRef}
      aria-busy={ariaBusy ?? 'true'}
      className={`skeleton-group${className ? ` ${className}` : ''}`}
    >
      {list.map((shape, index) => (
        <Skeleton key={index} shape={shape} pulse={false} />
      ))}
    </div>
  )
}
