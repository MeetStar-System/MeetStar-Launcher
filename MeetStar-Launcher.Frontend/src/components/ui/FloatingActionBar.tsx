import type { ReactNode, Ref } from 'react'
import './FloatingActionBar.css'

/** 列表底部的操作栏。调用方提供选择摘要和操作，并控制显示时机。 */
export default function FloatingActionBar({
  ref,
  inert,
  summary,
  children,
}: {
  inert?: boolean
  ref?: Ref<HTMLDivElement>
  summary: ReactNode
  children: ReactNode
}) {
  return (
    <div className="floating-action-bar" ref={ref} inert={inert}>
      <div className="floating-action-summary">{summary}</div>
      <div className="floating-action-buttons">{children}</div>
    </div>
  )
}
