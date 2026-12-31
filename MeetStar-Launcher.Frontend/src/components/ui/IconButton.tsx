import type { MouseEventHandler } from 'react'
import Icon from './Icon'
import { Tooltip } from './Tooltip'
import './IconButton.css'

/** 纯图标操作共用提示和读屏名称，禁用时由原生按钮阻止触发。 */
export default function IconButton({
  label,
  icon,
  disabled,
  onClick,
  danger = false,
}: {
  label: string
  icon: string
  disabled?: boolean
  onClick: MouseEventHandler<HTMLButtonElement>
  danger?: boolean
}) {
  return (
    <Tooltip content={label} side="left">
      <button
        type="button"
        aria-label={label}
        className={danger ? 'icon-btn icon-action danger' : 'icon-btn icon-action'}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon name={icon} size={18} />
      </button>
    </Tooltip>
  )
}
