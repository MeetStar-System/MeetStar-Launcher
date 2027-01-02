import type { MouseEventHandler, Ref } from 'react'
import GamepadIcon from '../GamepadIcon'
import { playTitleIcon, playButtonRipple, playSettingsIcon, replaySidebarIcon } from '../../motion'
import RefreshIcon from './RefreshIcon'
import Icon from './Icon'
import { Tooltip } from './Tooltip'
import './IconButton.css'

/** 纯图标操作默认共用提示和读屏名称，禁用时由原生按钮阻止触发。 */
export default function IconButton({
  ref,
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
  stageTool = false,
  windowAction,
  tooltipSide = 'left',
}: {
  ref?: Ref<HTMLButtonElement>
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
  stageTool?: boolean
  windowAction?: 'dock' | 'undock' | 'minimize' | 'maximize' | 'restore' | 'close'
  tooltipSide?: 'left' | 'top'
}) {
  const gamepad = icon === 'device-gamepad-2'
  const replay =
    busy || disabled
      ? undefined
      : windowAction
        ? playTitleIcon
        : gamepad
          ? playSettingsIcon
          : icon === 'settings'
            ? replaySidebarIcon
            : undefined
  return (
    <Tooltip content={tooltip} side={tooltipSide}>
      <button
        ref={ref}
        data-action={windowAction}
        onFocus={
          windowAction
            ? (e) => {
                if (e.currentTarget.matches(':focus-visible')) playTitleIcon(e.currentTarget)
              }
            : undefined
        }
        data-stage-layer={stageTool ? 'tools' : undefined}
        type={type}
        aria-haspopup={popup}
        aria-label={label}
        aria-busy={busy}
        className={['icon-btn icon-action', danger && 'danger', className]
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        onPointerDown={
          replay
            ? (event) => {
                if (event.button === 0 && event.isPrimary) playButtonRipple(event)
              }
            : undefined
        }
        onClickCapture={(event) => {
          if (!replay || !event.detail || !event.currentTarget.querySelector('.button-ripple'))
            playButtonRipple(event)
        }}
        data-section={gamepad ? 'games' : undefined}
        onPointerEnter={
          replay
            ? (event) => {
                if (event.pointerType === 'mouse') replay(event.currentTarget)
              }
            : undefined
        }
        onClick={
          replay
            ? (event) => {
                replay(event.currentTarget)
                onClick?.(event)
              }
            : onClick
        }
      >
        {icon === 'refresh' || busy ? (
          <RefreshIcon busy={busy} size={18} />
        ) : gamepad ? (
          <GamepadIcon size={20} />
        ) : (
          <Icon name={icon} size={icon === 'settings' ? 20 : 18} />
        )}
      </button>
    </Tooltip>
  )
}
