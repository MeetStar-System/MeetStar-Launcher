import type { SelectHTMLAttributes } from 'react'
import Icon from './Icon'

/** 单选下拉框沿用输入框样式，由系统提供键盘导航和选项弹层。 */
export default function Select(
  props: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'multiple' | 'size' | 'className'>,
) {
  return (
    <span className="ui-select">
      <select className="input" {...props} />
      <Icon name="chevron-right" size={14} />
    </span>
  )
}
