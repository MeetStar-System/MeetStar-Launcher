import LaunchButton from './LaunchButton'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import { playStaggerEnter, useForceMountPresence } from '../../motion'
import Icon from '../../components/ui/Icon'
import { relativeTime } from '../../format'
import GameIcon from '../../components/GameIcon'
import type { LauncherApp } from '../../types'

/** 展示最近启动记录，点击条目时由宿主页面发起启动。 */
export default function RecentCard({
  entries,
  resumeButton,
  launching,
  running,
  launch,
}: {
  resumeButton: ReactNode
  entries: { app: LauncherApp; at: number }[]
  launching: string | null
  running: string[]
  launch: (app: LauncherApp) => Promise<void>
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [hidden, attach] = useForceMountPresence(open, 'pop', toggle)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  useLayoutEffect(() => {
    if (!open || !root.current) return
    const tweens = playStaggerEnter(root.current, '.recent-list button', 'soft-reveal', 5)
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        toggle.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      tweens.forEach((tween) => tween.kill())
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  function row({ app, at }: (typeof entries)[number]) {
    const active = running.includes(app.name)
    const label = t('home.launchNamed').replace('{name}', app.name)
    return (
      <button
        key={app.name}
        type="button"
        className="recent-row"
        disabled={launching !== null || active}
        title={label}
        onClick={() => {
          if (open) toggle.current?.focus()
          setOpen(false)
          void launch(app)
        }}
      >
        <GameIcon app={app}>
          <Icon name="device-gamepad-2" size={32} />
        </GameIcon>
        <span>
          <small>
            {launching === app.name
              ? t('home.launching')
              : active
                ? t('home.running')
                : relativeTime(at, now)}
          </small>
          <strong>{app.name}</strong>
        </span>
        <svg className="recent-play" viewBox="0 0 32 32" aria-hidden="true">
          <path
            fill="currentColor"
            d="M12 10.9a1.4 1.4 0 0 1 2.1-1.2l8.2 5.1a1.4 1.4 0 0 1 0 2.4l-8.2 5.1a1.4 1.4 0 0 1-2.1-1.2z"
          />
        </svg>
      </button>
    )
  }
  const { app, at } = entries[0]
  const busy = launching === app.name
  const active = running.includes(app.name)
  return (
    <div className="home-recent" ref={root}>
      {!open && resumeButton}
      <div className="home-action-bar recent-actions">
        <LaunchButton
          busy={busy}
          running={active}
          disabled={launching !== null || active}
          label={t('home.launchNamed').replace('{name}', app.name)}
          onLaunch={() => {
            setOpen(false)
            void launch(app)
          }}
          icon={
            <GameIcon app={app}>
              <Icon name="device-gamepad-2" size={28} />
            </GameIcon>
          }
        >
          <small>
            {t('home.recent')} ·{' '}
            {busy ? t('home.launching') : active ? t('home.running') : relativeTime(at, now)}
          </small>
          <strong>{app.name}</strong>
        </LaunchButton>
        <span className="home-launch-divider" aria-hidden="true" />
        <button
          type="button"
          className="recent-toggle"
          ref={toggle}
          aria-expanded={open}
          aria-controls="recent-history"
          title={t('detail.history')}
          aria-label={t('detail.history')}
          onClick={() => setOpen(!open)}
        >
          <Icon name="chevron-right" size={18} />
        </button>
      </div>
      <div id="recent-history" ref={attach} hidden={hidden} inert={!open} className="recent-popup">
        <header>{t('detail.history')}</header>
        {!hidden && <div className="recent-list">{entries.map((entry) => row(entry))}</div>}
      </div>
    </div>
  )
}
