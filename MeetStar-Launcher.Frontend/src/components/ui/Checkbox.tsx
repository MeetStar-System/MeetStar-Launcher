import type { InputHTMLAttributes } from 'react'
import Icon from './Icon'

/** 保留原生复选框的焦点和表单语义，勾选标记跟随主题。 */
export default function Checkbox(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>,
) {
  return (
    <span className="ui-checkbox">
      <input type="checkbox" {...props} />
      <Icon name="check" size={14} />
    </span>
  )
}
