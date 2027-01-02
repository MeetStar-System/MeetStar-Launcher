import { lazy, Suspense, useLayoutEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLocale } from '../../i18n/react'
import { playTitleIcon, useForceMountPresence, useEnter } from '../../motion'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import IconButton from '../../components/ui/IconButton'
import Select from '../../components/ui/Select'
import Segmented from '../../components/ui/Segmented'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import LogView from './logs/LogView'
import { DebugTools } from './SettingsView'
import type { LauncherApp } from '../../types'
import './DebugPanel.css'

const GamePreferencesView = lazy(() => import('../home/GamePreferencesView'))
type Props = {
  games: LauncherApp[]
  running: string[]
  level: string
  setLevel: (value: string) => void
  copy: () => Promise<boolean>
  replay: () => void
}
import Diagnostics from './Diagnostics'
type Page = 'tools' | 'logs' | 'game' | 'diagnostics'

function Content({ children }: { children: React.ReactNode }) {
  const enter = useEnter<HTMLDivElement>()
  return (
    <div className="debug-content" ref={enter}>
      {children}
    </div>
  )
}

/** 保留主路由与视图状态。停靠只移动入口，实时日志随浮窗退场解除订阅。 */
export default function DebugPanel({ games, running, level, setLevel, copy, replay }: Props) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const [full, setFull] = useState(false)
  const [docked, setDocked] = useState(false)
  const [snap, setSnap] = useState(false)
  const [page, setPage] = useState<Page>('tools')
  const [selection, setSelection] = useState('')
  const options = games.map(({ name, instanceId }) => ({ value: instanceId ?? name, label: name }))
  const game = games.find((item) => (item.instanceId ?? item.name) === selection) ?? games[0]
  const gameKey = JSON.stringify([game?.instanceId, game?.name, game?.executablePath])
  const [dragPoint, setDragPoint] = useState<{ left: number; top: number }>()
  const [savedPoint, setSavedPoint] = useState<{ left: number; top: number }>()
  const point = dragPoint ?? savedPoint
  const [buttonPoint, setButtonPoint] = useState<{ left: number; top: number }>()
  const [moving, setMoving] = useState<{ left: number; top: number }>()
  const buttonDrag = useRef<{
    id: number
    x: number
    y: number
    left: number
    top: number
    edge: number
  } | null>(null)
  const moved = useRef(false)
  const minimizedFull = useRef(false)
  const [slot, setSlot] = useState<Element | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; edge: number } | null>(null)
  const [hidden, presence] = useForceMountPresence(open, 'pop', trigger)

  useLayoutEffect(() => {
    if (!open) return
    const main = document.querySelector<HTMLElement>('.body > main')
    const side = document.querySelector<HTMLElement>('.body > .sidebar')
    const blocked = [main, side].filter(
      (node): node is HTMLElement => !!node && !node.inert && full,
    )
    blocked.forEach((node) => (node.inert = true))
    frame.current?.focus({ preventScroll: true })
    return () => {
      blocked.forEach((node) => (node.inert = false))
    }
  }, [open, full])
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!open && restoreFocus.current) {
      trigger.current?.focus({ preventScroll: true })
      restoreFocus.current = false
    }
  }, [open, docked])
  function minimize() {
    minimizedFull.current = full
    close()
  }
  function close() {
    drag.current = null
    setSnap(false)
    restoreFocus.current = true
    setOpen(false)
  }
  function toggleDock() {
    setSlot(document.querySelector('.sb-settings-slot'))
    setDocked(!docked)
    if (!docked) close()
  }
  const dragHandlers: React.HTMLAttributes<HTMLElement> = {
    onPointerDown(e) {
      if (full || e.button !== 0 || !e.isPrimary) return
      const box = frame.current!.getBoundingClientRect()
      drag.current = {
        x: e.clientX - box.left,
        y: e.clientY - box.top,
        edge: document.querySelector('.sidebar')?.getBoundingClientRect().right ?? 0,
      }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e) {
      const d = drag.current
      if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      setDragPoint({ left: e.clientX - d.x, top: e.clientY - d.y })
      setSnap(e.clientX <= d.edge + 16)
    },
    onPointerUp(e) {
      const d = drag.current
      if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
      if (dragPoint && e.clientX <= d.edge + 16) {
        // 收起动画从松手处开始，重开时恢复停靠前的位置。
        setSlot(document.querySelector('.sb-settings-slot'))
        setDocked(true)
        close()
      } else if (dragPoint) {
        setSavedPoint(dragPoint)
        setDragPoint(undefined)
      }
      drag.current = null
      setSnap(false)
    },
    onLostPointerCapture() {
      if (drag.current) setDragPoint(undefined)
      drag.current = null
      setSnap(false)
    },
  }
  const label = t('workspace.tools')
  const launch = (
    <Btn
      ref={trigger}
      variant={docked ? 'ghost' : 'primary'}
      className="debug-launch"
      data-action="terminal"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse' && !e.buttons) playTitleIcon(e.currentTarget)
      }}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) playTitleIcon(e.currentTarget)
      }}
      title={label}
      aria-label={label}
      aria-expanded={open}
      inert={open}
      data-snap={!!moving && snap}
      style={{
        visibility: open || (moving && docked) ? 'hidden' : 'visible',
        ...(!docked && buttonPoint
          ? {
              left: 'clamp(0px,' + buttonPoint.left + 'px,100vw - var(--debug-size))',
              top: 'clamp(44px,' + buttonPoint.top + 'px,100vh - var(--debug-size))',
            }
          : {}),
        ...(!docked && moving ? moving : {}),
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        const { left, top } = e.currentTarget.getBoundingClientRect()
        moved.current = false
        buttonDrag.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          left,
          top,
          edge: document.querySelector('.sidebar')?.getBoundingClientRect().right ?? 0,
        }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = buttonDrag.current
        if (!d || d.id !== e.pointerId) return
        const dx = e.clientX - d.x,
          dy = e.clientY - d.y
        if (!moved.current && Math.hypot(dx, dy) < 5) return
        moved.current = true
        setMoving({
          left: Math.max(0, Math.min(innerWidth - e.currentTarget.offsetWidth, d.left + dx)),
          top: Math.max(44, Math.min(innerHeight - e.currentTarget.offsetHeight, d.top + dy)),
        })
        setSnap(e.clientX <= d.edge + 16)
      }}
      onPointerUp={(e) => {
        const d = buttonDrag.current
        if (!d || d.id !== e.pointerId) return
        if (moving) {
          const target = document.querySelector('.sb-settings-slot')
          const dock = !!target && e.clientX <= d.edge + 16
          setSlot(target)
          setDocked(dock)
          if (!dock) setButtonPoint(moving)
          if (dock !== docked) restoreFocus.current = true
        }
        buttonDrag.current = null
        setMoving(undefined)
        setSnap(false)
      }}
      onLostPointerCapture={(e) => {
        if (buttonDrag.current?.id !== e.pointerId) return
        buttonDrag.current = null
        setMoving(undefined)
        setSnap(false)
      }}
      onClick={(e) => {
        // 指针捕获结束后浏览器仍会合成 click，键盘激活的 detail 为零。
        if (e.detail && moved.current) return
        setDragPoint(undefined)
        setFull(minimizedFull.current)
        minimizedFull.current = false
        setOpen(true)
      }}
    >
      <Icon name="terminal-2" size={21} />
    </Btn>
  )
  return (
    <>
      {moving && docked && (
        <span aria-hidden="true" className="debug-drag-preview" style={moving}>
          <Icon name="terminal-2" size={21} />
        </span>
      )}
      {slot && docked
        ? createPortal(
            <div className="debug-dock" data-open={open}>
              {launch}
            </div>,
            slot,
          )
        : launch}
      {!hidden && (
        <div
          ref={presence}
          inert={!open}
          className="debug-layer"
          data-full={full}
          data-snap={snap}
          style={
            !full && point
              ? {
                  left: 'clamp(0px,' + point.left + 'px,100vw - var(--debug-w))',
                  top: 'clamp(44px,' + point.top + 'px,100vh - var(--debug-h))',
                }
              : undefined
          }
        >
          <div
            className="debug-frame"
            role="dialog"
            aria-label={label}
            aria-modal={full}
            ref={frame}
            tabIndex={-1}
            onKeyDown={(e) => {
              if (
                e.key !== 'Escape' ||
                e.defaultPrevented ||
                !frame.current?.contains(e.target as Node)
              )
                return
              e.preventDefault()
              e.stopPropagation()
              if (full) setFull(false)
              else close()
            }}
          >
            <header className="debug-head">
              <strong {...dragHandlers}>{snap ? t('workspace.dock') : label}</strong>
              <IconButton
                icon="layout-sidebar"
                windowAction={docked ? 'undock' : 'dock'}
                label={t(docked ? 'workspace.undock' : 'workspace.dock')}
                onClick={toggleDock}
              />
              <IconButton
                icon="window-minimize"
                windowAction="minimize"
                label={t('titlebar.minimize')}
                onClick={minimize}
              />
              <IconButton
                windowAction={full ? 'restore' : 'maximize'}
                icon={full ? 'window-restore' : 'window-maximize'}
                label={t(full ? 'workspace.restore' : 'workspace.maximize')}
                onClick={() => setFull(!full)}
              />
              <IconButton
                icon="x"
                windowAction="close"
                label={t('common.close')}
                onClick={() => {
                  setPage('tools')
                  setSelection('')
                  close()
                }}
              />
            </header>
            <Segmented<Page>
              label={label}
              value={page}
              onChange={setPage}
              options={[
                { value: 'tools', label },
                { value: 'logs', label: t('logView.live') },
                { value: 'diagnostics', label: t('diag.title') },
                { value: 'game', label: t('workspace.game') },
              ]}
            />
            <Content key={page}>
              {page === 'tools' ? (
                <DebugTools
                  logLevel={level}
                  onUpdateLogLevel={setLevel}
                  onCopyBuildInfo={copy}
                  onReplayEntrance={() => {
                    close()
                    replay()
                  }}
                />
              ) : page === 'diagnostics' && game ? (
                <>
                  <Select
                    label={t('workspace.game')}
                    options={options}
                    value={game.instanceId ?? game.name}
                    onChange={setSelection}
                  />
                  <Diagnostics key={gameKey} game={game} />
                </>
              ) : page === 'logs' ? (
                <LogView />
              ) : game ? (
                <>
                  <Select
                    label={t('workspace.game')}
                    options={options}
                    value={game.instanceId ?? game.name}
                    onChange={setSelection}
                  />
                  <Suspense fallback={<SkeletonGroup shapes={2} />}>
                    {' '}
                    <GamePreferencesView
                      key={gameKey}
                      name={game.name}
                      instanceId={game.instanceId}
                      developerMode
                      debugOnly
                      running={running.includes(game.name)}
                      onBack={close}
                    />
                  </Suspense>
                </>
              ) : (
                <p>{t('home.missing')}</p>
              )}
            </Content>
            {!full && (
              <span className="debug-position" {...dragHandlers} title={t('workspace.move')}>
                <Icon name="grip-vertical" size={16} />
              </span>
            )}
          </div>
        </div>
      )}
    </>
  )
}
