import { useCountUp } from '../../motion'

/** 仅补间可见数值，业务状态和读屏名称直接使用目标值。 */
export default function Count({
  value,
  format = String,
  className,
}: {
  value: number
  format?: (value: number) => string
  className?: string
}) {
  const ref = useCountUp(value, format)
  return (
    <span ref={ref} className={className}>
      {format(value)}
    </span>
  )
}
