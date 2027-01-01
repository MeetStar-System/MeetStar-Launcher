import type { ReactNode } from 'react'
import Btn from '../../components/ui/Btn'
import { playEnter, useChangeTween } from '../../motion'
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
  const state = busy ? 'busy' : running ? 'running' : 'idle'
  const symbol = useChangeTween<HTMLSpanElement>(state, (el) => playEnter(el, 'rise'))
  const text = useChangeTween<HTMLSpanElement>(state, (el) => playEnter(el, 'item'))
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
      <span ref={symbol} className="home-launch-symbol" aria-hidden="true">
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
      <span ref={text} className="home-launch-text" aria-live="polite">
        {children}
      </span>
    </Btn>
  )
}
