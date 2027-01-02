import { lazy, Suspense, useLayoutEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLocale } from '../../i18n/react'
import { useForceMountPresence, useEnter } from '../../motion'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import IconButton from '../../components/ui/IconButton'
import Select from '../../components/ui/Select'
import Segmented from '../../components/ui/Segmented'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import LogView from './logs/LogView'
import { DebugTools } from './SettingsView'
import './DebugPanel.css'

const GamePreferencesView = lazy(() => import('../home/GamePreferencesView'))
type Props = {
  games: string[]
  running: string[]
  level: string
  setLevel: (value: string) => void
  copy: () => Promise<boolean>
  replay: () => void
}
type Page = 'tools' | 'logs' | 'game'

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
  const [name, setName] = useState('')
  const game = games.includes(name) ? name : games[0]
  const [point, setPoint] = useState<{ left: number; top: number }>()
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
  const label = t('workspace.tools')
  const launch = (
    <Btn
      ref={trigger}
      variant={docked ? 'ghost' : 'primary'}
      className="debug-launch"
      title={label}
      aria-label={label}
      aria-expanded={open}
      inert={open}
      style={{ visibility: open ? 'hidden' : 'visible' }}
      onClick={() => {
        setFull(false)
        setOpen(true)
      }}
    >
      <Icon name="terminal-2" size={21} />
    </Btn>
  )
  return (
    <>
      {slot && docked ? createPortal(launch, slot) : launch}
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
              <strong
                onPointerDown={(e) => {
                  if (full || e.button !== 0 || !e.isPrimary) return
                  const box = frame.current!.getBoundingClientRect()
                  drag.current = {
                    x: e.clientX - box.left,
                    y: e.clientY - box.top,
                    edge: document.querySelector('.sidebar')?.getBoundingClientRect().right ?? 0,
                  }
                  e.currentTarget.setPointerCapture(e.pointerId)
                }}
                onPointerMove={(e) => {
                  const d = drag.current
                  if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                  setPoint({ left: e.clientX - d.x, top: e.clientY - d.y })
                  setSnap(e.clientX <= d.edge + 16)
                }}
                onPointerUp={(e) => {
                  if (drag.current && e.clientX <= drag.current.edge + 16) {
                    setSlot(document.querySelector('.sb-settings-slot'))
                    setDocked(true)
                    close()
                  }
                  drag.current = null
                  setSnap(false)
                }}
                onLostPointerCapture={() => {
                  drag.current = null
                  setSnap(false)
                }}
              >
                <Icon name="grip-vertical" />
                {snap ? t('workspace.dock') : label}
              </strong>
              <IconButton
                icon="layout-sidebar"
                label={t(docked ? 'workspace.undock' : 'workspace.dock')}
                onClick={toggleDock}
              />
              <IconButton
                icon={full ? 'copy' : 'external-link'}
                label={t(full ? 'workspace.restore' : 'workspace.maximize')}
                onClick={() => setFull(!full)}
              />
              <IconButton icon="x" label={t('common.close')} onClick={close} />
            </header>
            <Segmented<Page>
              label={label}
              value={page}
              onChange={setPage}
              options={[
                { value: 'tools', label },
                { value: 'logs', label: t('logView.live') },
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
              ) : page === 'logs' ? (
                <LogView />
              ) : game ? (
                <>
                  <Select
                    label={t('workspace.game')}
                    options={games.map((value) => ({ value, label: value }))}
                    value={game}
                    onChange={setName}
                  />
                  <Suspense fallback={<SkeletonGroup shapes={2} />}>
                    {' '}
                    <GamePreferencesView
                      key={game}
                      name={game}
                      developerMode
                      debugOnly
                      running={running.includes(game)}
                      onBack={close}
                    />
                  </Suspense>
                </>
              ) : (
                <p>{t('home.missing')}</p>
              )}
            </Content>
          </div>
        </div>
      )}
    </>
  )
}
