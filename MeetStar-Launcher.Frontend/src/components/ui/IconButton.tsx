import type { MouseEventHandler } from 'react'
import RefreshIcon from './RefreshIcon'
import Icon from './Icon'
import { Tooltip } from './Tooltip'
import './IconButton.css'

/** 纯图标操作默认共用提示和读屏名称，禁用时由原生按钮阻止触发。 */
export default function IconButton({
  label,
  type = 'button',
  'aria-haspopup': popup,
  icon,
  tooltip = label,
  disabled,
  busy,
  className,
  onClick,
  danger = false,
  tooltipSide = 'left',
}: {
  label: string
  type?: 'button' | 'submit'
  'aria-haspopup'?: 'dialog'
  icon: string
  tooltip?: string
  disabled?: boolean
  busy?: boolean
  className?: string
  onClick?: MouseEventHandler<HTMLButtonElement>
  danger?: boolean
  tooltipSide?: 'left' | 'top'
}) {
  return (
    <Tooltip content={tooltip} side={tooltipSide}>
      <button
        type={type}
        aria-haspopup={popup}
        aria-label={label}
        aria-busy={busy}
        className={['icon-btn icon-action', danger && 'danger', className]
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        onClick={onClick}
      >
        {icon === 'refresh' || busy ? (
          <RefreshIcon busy={busy} size={18} />
        ) : (
          <Icon name={icon} size={18} />
        )}
      </button>
    </Tooltip>
  )
}
