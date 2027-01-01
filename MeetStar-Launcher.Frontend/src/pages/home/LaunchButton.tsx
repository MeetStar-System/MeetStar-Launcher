import type { ReactNode } from 'react'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import { playEnter, useChangeTween } from '../../motion'
import Icon from '../../components/ui/Icon'

/** 首页和游戏页共用启动状态与播放动效。 */
export default function LaunchButton({
  busy,
  running,
  failed = false,
  disabled,
  label,
  onLaunch,
  icon,
  children,
}: {
  busy: boolean
  running: boolean
  failed?: boolean
  disabled: boolean
  label: string
  onLaunch: () => void
  icon?: ReactNode
  children: ReactNode
}) {
  const { t } = useLocale()
  const state = busy ? 'busy' : running ? 'running' : failed ? 'failed' : 'idle'
  const retry = state === 'failed'
  const name = retry ? t('home.launchRetry') + ' · ' + label : label
  const text = useChangeTween<HTMLSpanElement>(state, (el) => playEnter(el, 'item'))
  return (
    <Btn
      variant="ghost"
      className="home-launch-btn"
      disabled={disabled}
      aria-busy={busy}
      data-launch-state={state}
      title={name}
      aria-label={name}
      onClick={onLaunch}
    >
      <span className="home-launch-symbol" aria-hidden="true">
        <span data-phase="idle">
          <span className="home-play-track">
            <Icon name="player-play-filled" size={18} />
            <Icon name="player-play-filled" size={18} />
          </span>
        </span>
        <span data-phase="busy">
          <Icon name="refresh" size={18} className={busy ? 'icon-spin' : undefined} />
        </span>
        <span data-phase="running">
          <Icon name="check" size={20} />
        </span>
        <span data-phase="failed">
          <Icon name="refresh" size={18} />
        </span>
      </span>
      {icon}
      <span ref={text} className="home-launch-text" aria-live="polite">
        {retry && !icon ? t('home.launchRetry') : children}
      </span>
    </Btn>
  )
}
