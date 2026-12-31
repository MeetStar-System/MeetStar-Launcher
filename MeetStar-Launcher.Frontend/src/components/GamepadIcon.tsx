import Icon from './ui/Icon'
import './GamepadIcon.css'

/** 游戏库和游戏设置共用手柄与按键高亮位置。 */
export default function GamepadIcon({ size }: { size: number }) {
  return (
    <svg
      className="gamepad-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <Icon name="device-gamepad-2" size={24} />
      <g fill="currentColor" stroke="none">
        <circle data-part="key" cx="8" cy="10" r="2.5" opacity="0" />
        <circle data-part="key" cx="15" cy="10" r="2.5" opacity="0" />
      </g>
    </svg>
  )
}
