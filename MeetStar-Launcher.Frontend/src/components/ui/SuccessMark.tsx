import { useLayoutEffect, useRef } from 'react'
import { playToastMark } from '../../motion'

/** 由操作成功状态挂载，和通知共用对勾描边。读屏沿用按钮名称与状态文案。 */
export default function SuccessMark() {
  const mark = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => playToastMark(mark.current!), [])
  return (
    <span ref={mark} style={{ display: 'inline-flex' }} aria-hidden="true">
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path pathLength="1" strokeDasharray="1" d="M5 12l4 4L19 6" />
      </svg>
    </span>
  )
}
