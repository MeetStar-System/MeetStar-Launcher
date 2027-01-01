import type { ReactNode } from 'react'
import { playEnter, useChangeTween, useLabelWidth } from '../../motion'
import Icon from './Icon'

/** 状态切换只替换按钮内容。操作和焦点仍属于原按钮。 */
export default function ActionLabel({
  state,
  busy,
  children,
}: {
  state: string
  busy?: boolean
  children: ReactNode
}) {
  const width = useLabelWidth(state)
  const ref = useChangeTween<HTMLSpanElement>(state, (element) => playEnter(element, 'rise'))
  return (
    <span className="action-label" ref={width}>
      <span className="action-label" ref={ref}>
        {busy && <Icon name="refresh" className="icon-spin" />}
        {children}
      </span>
    </span>
  )
}
