import type { ReactNode } from 'react'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'

/** 首页和游戏页共用启动状态与播放动效。 */
export default function LaunchButton({
  busy,
  running,
  disabled,
  label,
  onLaunch,
  icon,
  children,
}: {
  busy: boolean
  running: boolean
  disabled: boolean
  label: string
  onLaunch: () => void
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <Btn
      variant="ghost"
      className="home-launch-btn"
      disabled={disabled}
      aria-busy={busy}
      title={label}
      aria-label={label}
      onClick={onLaunch}
    >
      <span className="home-launch-symbol" aria-hidden="true">
        {busy ? (
          <Icon name="refresh" size={18} className="icon-spin" />
        ) : running ? (
          <Icon name="check" size={20} />
        ) : (
          <span className="home-play-track">
            <Icon name="player-play-filled" size={18} />
            <Icon name="player-play-filled" size={18} />
          </span>
        )}
      </span>
      {icon}
      <span className="home-launch-text" aria-live="polite">
        {children}
      </span>
    </Btn>
  )
}
