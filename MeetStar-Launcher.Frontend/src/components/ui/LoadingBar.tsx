import { useLoadingBar } from '../../motion'
import './LoadingBar.css'

/** 未知总量时显示往返指示条，减少动效模式改用文字。 */
export default function LoadingBar({ label, width }: { label: string; width: number }) {
  const ref = useLoadingBar()
  return (
    <span className="loading-bar" role="progressbar" aria-label={label} style={{ maxWidth: width }}>
      <span ref={ref} className="loading-bar-segment" />
      <span className="loading-bar-label">{label}</span>
    </span>
  )
}
