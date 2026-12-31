import type { InputHTMLAttributes } from 'react'
import './Checkbox.css'

/** 保留原生复选框的焦点和表单语义，勾选标记跟随主题。 */
export default function Checkbox({
  variant = 'default',
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & {
  variant?: 'default' | 'overlay'
}) {
  return (
    <span className="ui-checkbox" data-variant={variant}>
      <input type="checkbox" {...props} />
      <svg aria-hidden="true" viewBox="0 0 18 18">
        <path
          d="M4.2 9.1 7.5 12.3 13.8 5.8"
          pathLength="1"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}
