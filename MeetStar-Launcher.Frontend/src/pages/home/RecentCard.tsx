import LaunchButton from './LaunchButton'
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import { playEnter, playExit, prefersReducedMotion, useForceMountPresence } from '../../motion'
import Icon from '../../components/ui/Icon'
import { relativeTime } from '../../format'
import GameIcon from '../../components/GameIcon'
import type { LauncherApp } from '../../types'

type Entry = { app: LauncherApp; at: number }

/** 历史列表切换当前游戏，主按钮负责启动。 */
export default function RecentCard({
  entries,
  current,
  onSelect,
  resumeButton,
  launching,
  failedLaunch,
  running,
  launch,
}: {
  resumeButton: ReactNode
  entries: Entry[]
  current: Entry
  onSelect: (name: string) => void
  failedLaunch?: string | null
  launching: string | null
  running: string[]
  launch: (app: LauncherApp) => Promise<void>
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [hidden, attach] = useForceMountPresence(open, 'pop', toggle)
  const [slide, setSlide] = useState<{ from: Entry; direction: number } | null>(null)
  const track = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!slide || !track.current) return
    const [outgoing, incoming] = track.current.children
    const enter = playEnter(incoming as HTMLElement, 'gallerySlide', { direction: slide.direction })
    const exit = playExit(outgoing as HTMLElement, 'gallerySlide', {
      direction: slide.direction,
      onDone: () => setSlide(null),
    })
    return () => {
      enter.kill()
      exit.kill()
    }
  }, [slide])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  useLayoutEffect(() => {
    if (!open || !root.current) return
    // 只滚动历史列表，避免展开过程中带动首页或改变按钮位置。
    const list = root.current.querySelector<HTMLElement>('.recent-list')
    const selected = list?.querySelector<HTMLElement>('.recent-row[aria-pressed="true"]')
    if (list && selected) {
      const viewport = list.getBoundingClientRect()
      const row = selected.getBoundingClientRect()
      if (row.top < viewport.top) list.scrollTop += row.top - viewport.top
      else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom
    }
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
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  function row({ app, at }: (typeof entries)[number]) {
    const active = running.includes(app.name)
    const chosen = app.name === current.app.name
    return (
      <button
        key={app.name}
        type="button"
        className="recent-row"
        aria-pressed={chosen}
        title={app.name}
        onClick={() => {
          if (open) toggle.current?.focus()
          setOpen(false)
          if (chosen) return
          if (!prefersReducedMotion())
            setSlide({
              from: current,
              direction:
                entries.findIndex((item) => item.app === app) > entries.indexOf(current) ? 1 : -1,
            })
          onSelect(app.name)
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
        {chosen && <Icon name="check" size={18} />}
      </button>
    )
  }
  function launchButton({ app, at }: Entry, outgoing = false) {
    const busy = launching === app.name
    const active = running.includes(app.name)
    return (
      <div className="recent-slide" key={app.name} inert={outgoing} aria-hidden={outgoing}>
        <LaunchButton
          busy={busy}
          failed={failedLaunch === app.name}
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
            {busy
              ? t('home.launching')
              : active
                ? t('home.running')
                : failedLaunch === app.name
                  ? t('home.launchRetry')
                  : relativeTime(at, now)}
          </small>
          <strong>{app.name}</strong>
        </LaunchButton>
      </div>
    )
  }
  return (
    <div className="home-recent" ref={root}>
      <div className="recent-resume" inert={!hidden}>
        {resumeButton}
      </div>
      <div className="home-action-bar recent-actions">
        <div className="recent-track" ref={track}>
          {slide && launchButton(slide.from, true)}
          {launchButton(current)}
        </div>
        <span className="home-launch-divider" aria-hidden="true" />
        <button
          type="button"
          className="btn btn-ghost recent-toggle"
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
