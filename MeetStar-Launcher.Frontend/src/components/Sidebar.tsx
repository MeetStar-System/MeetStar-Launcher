import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Ref } from 'react'
import { useLocale } from '../i18n/react'
import GamepadIcon from './GamepadIcon'
import {
  positionIndicator,
  stretchSidebarPill,
  playButtonRipple,
  replaySidebarIcon,
  playSettingsIcon,
  playHomeDoor,
  previewSidebarToggle,
} from '../motion'
import GameIcon from './GameIcon'
import type { LauncherApp } from '../types'
import Icon from './ui/Icon'
import { Skeleton } from './ui/Skeleton'
import './Sidebar.css'

interface SidebarProps {
  /** 主区显示欢迎页或游戏首页时为真。 */
  homeActive: boolean
  /** 游戏库处于激活态：网格本身与游戏详情都算这一支 */
  collectionActive: boolean
  /** 设置视图处于激活态：侧栏里的设置行也会吃到滚动胶图 */
  settingsActive: boolean
  downloadsActive?: boolean
  onDownloads?: () => void
  recentGames: LauncherApp[]
  selectedName: string | null
  /** 启动期最近列表未就绪：用骨架行占位，避免行数从 0 弹到 5 */
  loading?: boolean
  onSelectGame: (name: string) => void
  onHome: () => void
  onCollection: () => void
  onSettings: () => void
  /** 父组件用来在主区被点击时收起侧栏 */
  ref?: Ref<SidebarHandle>
}

export interface SidebarHandle {
  collapse: () => void
}

/* —— 侧栏状态：默认收缩成图标轨道；记忆用 v2 键 —— */
const SIDEBAR_KEY = 'meetstar.sidebar.v2'
const WIDTH_MIN = 208
const WIDTH_MAX = 380
const WIDTH_DEFAULT = 264
const WIDTH_COLLAPSED = 64

const fit = (value: number) => Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, Math.round(value)))

interface SavedSize {
  width: number
  collapsed: boolean
}

function readSize(): SavedSize {
  try {
    const raw = localStorage.getItem(SIDEBAR_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        typeof (parsed as { width?: unknown }).width === 'number' &&
        typeof (parsed as { collapsed?: unknown }).collapsed === 'boolean'
      ) {
        const value = parsed as SavedSize
        return { width: fit(value.width), collapsed: value.collapsed }
      }
    }
  } catch {
    // 记录损坏就用默认值
  }
  return { width: WIDTH_DEFAULT, collapsed: true }
}

function persistSize(size: SavedSize) {
  try {
    localStorage.setItem(SIDEBAR_KEY, JSON.stringify(size))
  } catch {
    // 存不下只影响下次启动的记忆
  }
}

export default function Sidebar({
  homeActive,
  collectionActive,
  settingsActive,
  downloadsActive,
  onDownloads,
  recentGames,
  selectedName,
  loading = false,
  onSelectGame,
  onHome,
  onCollection,
  onSettings,
  ref,
}: SidebarProps) {
  const { t } = useLocale()
  const [size, setSize] = useState<SavedSize>(readSize)
  const [dragging, setDragging] = useState(false)

  const listRef = useRef<HTMLElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const gripRef = useRef<HTMLDivElement>(null)
  const togglePreview = useRef<Animation | undefined>(undefined)
  const pillPlaced = useRef(false)
  const dragStart = useRef({ x: 0, width: 0 })

  // 主区被点击时由 App 调用：展开态只是临时借用宽度，视线移开就收回。
  // 只由外部点击触发，侧栏内部（行、开关、拖宽手柄）不受影响。
  useImperativeHandle(
    ref,
    () => ({
      collapse: () => {
        setSize((current) => {
          if (current.collapsed) return current
          const next = { ...current, collapsed: true }
          persistSize(next)
          return next
        })
      },
    }),
    [],
  )

  /* —— 滑动选中胶图：一块圆角背景随选中项滑过去 —— */
  const updatePill = useCallback(() => {
    const nav = listRef.current
    const pill = pillRef.current
    if (!nav || !pill) return

    const target = nav.querySelector<HTMLElement>('.game-row[aria-selected="true"]')
    if (!target) {
      stretchSidebarPill(pill, 0)
      pill.style.opacity = '0'
      pillPlaced.current = false
      return
    }

    positionIndicator(pill, target, pillPlaced.current)

    // 首次定位直接显示，后续导航从当前位置过渡。
    if (!pillPlaced.current) {
      pill.style.transition = 'none'
      void pill.offsetHeight
      pill.style.transition = ''
      pillPlaced.current = true
    }
    pill.style.opacity = '1'
  }, [])

  useEffect(() => {
    updatePill()
    const nav = listRef.current
    if (!nav || typeof ResizeObserver === 'undefined') return
    const sidebar = nav.parentElement
    const frame = sidebar?.closest<HTMLElement>('.window')
    function syncCoverWidth() {
      if (sidebar && frame) {
        frame.style.setProperty('--sb-cover-width', `${sidebar.getBoundingClientRect().width}px`)
      }
    }

    syncCoverWidth()
    const observer = new ResizeObserver(() => {
      updatePill()
      syncCoverWidth()
    })
    if (sidebar) observer.observe(sidebar)
    observer.observe(nav)
    for (const child of Array.from(nav.children)) observer.observe(child as Element)
    return () => {
      observer.disconnect()
      frame?.style.removeProperty('--sb-cover-width')
    }
  }, [recentGames, updatePill])

  useEffect(() => {
    updatePill()
  }, [
    homeActive,
    collectionActive,
    settingsActive,
    downloadsActive,
    selectedName,
    size.collapsed,
    size.width,
    updatePill,
  ])

  /* —— 拖拽调宽：按住右缘手柄横向拖动；拖拽期间关掉宽度过渡避免「追手感」 —— */
  function onGripDown(event: React.PointerEvent) {
    if (size.collapsed) return
    setDragging(true)
    dragStart.current = { x: event.clientX, width: size.width }
    gripRef.current?.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function onGripMove(event: React.PointerEvent) {
    if (!dragging) return
    const next = fit(dragStart.current.width + event.clientX - dragStart.current.x)
    setSize((current) => ({ ...current, width: next }))
  }

  function onGripUp(event: React.PointerEvent) {
    if (!dragging) return
    setDragging(false)
    gripRef.current?.releasePointerCapture(event.pointerId)
    persistSize(size)
  }

  function onGripReset() {
    setSize({ width: WIDTH_DEFAULT, collapsed: size.collapsed })
    persistSize({ width: WIDTH_DEFAULT, collapsed: size.collapsed })
  }

  function toggleCollapsed(event: React.MouseEvent<HTMLButtonElement>) {
    togglePreview.current?.cancel()
    togglePreview.current = previewSidebarToggle(event.currentTarget)
    const next = { ...size, collapsed: !size.collapsed }
    setSize(next)
    persistSize(next)
  }

  return (
    <aside
      className={`sidebar pane${size.collapsed ? ' collapsed' : ''}${dragging ? ' dragging' : ''}`}
      style={
        {
          '--sb-w': size.collapsed ? `${WIDTH_COLLAPSED}px` : `${size.width}px`,
        } as React.CSSProperties
      }
    >
      <div className="sb-brand">
        <span className="sb-brand-logo" aria-hidden="true" />
        <span className="row-body">
          <span className="row-name">{t('settings.about.name')}</span>
          {__APP_RELEASE_CHANNEL__ !== 'stable' && (
            <span className="sb-brand-channel" aria-hidden={size.collapsed}>
              {t(`release.channels.${__APP_RELEASE_CHANNEL__}`)}
            </span>
          )}
        </span>
      </div>
      <nav
        onClickCapture={playButtonRipple}
        ref={listRef}
        className="sb-nav"
        role="listbox"
        aria-label={t('sidebar.nav')}
      >
        <div ref={pillRef} className="sb-pill" aria-hidden="true" />

        {/* 展开开关：与列表行同构（同一行高、同一徽标），两种形态观感一致 */}
        <button
          type="button"
          className="game-row sb-toggle-row"
          aria-label={size.collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          aria-expanded={!size.collapsed}
          title={size.collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          onPointerEnter={(event) => {
            if (event.pointerType !== 'mouse') return
            togglePreview.current?.cancel()
            togglePreview.current = previewSidebarToggle(event.currentTarget)
          }}
          onClick={toggleCollapsed}
        >
          <span className="row-emblem">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path className="sb-divider" d="M8 4v16" />
            </svg>
          </span>
          <span className="row-body">
            <span className="row-name">{t('sidebar.collapse')}</span>
          </span>
        </button>

        <button
          type="button"
          className="game-row sb-home"
          role="option"
          aria-label={t('sidebar.home')}
          aria-selected={homeActive && selectedName === null}
          title={size.collapsed ? t('sidebar.home') : undefined}
          disabled={loading}
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse' && !loading) playHomeDoor(event.currentTarget)
          }}
          onClick={(event) => {
            playHomeDoor(event.currentTarget)
            onHome()
          }}
        >
          <span className="row-emblem">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3 11 12 3l9 8M5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V10" />
              <path d="M9 20v-8h6v8" strokeOpacity=".32" />
              <path className="sb-door" d="M9 12h6v8H9z" fill="currentColor" fillOpacity=".22" />
            </svg>
          </span>
          <span className="row-body">
            <span className="row-name">{t('sidebar.home')}</span>
          </span>
        </button>

        {loading &&
          Array.from({ length: 3 }, (_, index) => (
            // 骨架行：与真实行同高同构图，数据到位后替换为真实行，不弹版
            <div className="game-row sb-skeleton-row" key={`skeleton-${index}`} aria-hidden="true">
              <Skeleton shape="circle" width="30px" height="30px" pulse={false} />
              <span className="row-body">
                <Skeleton shape="line" width="72%" pulse={false} />
              </span>
            </div>
          ))}

        {!loading &&
          recentGames.map((app) => {
            return (
              <button
                key={app.name}
                type="button"
                className="game-row sb-recent-game"
                role="option"
                aria-selected={homeActive && app.name === selectedName}
                aria-label={app.name}
                title={app.name}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') replaySidebarIcon(event.currentTarget)
                }}
                onClick={(event) => {
                  replaySidebarIcon(event.currentTarget)
                  onSelectGame(app.name)
                }}
              >
                <span className="row-emblem sb-recent-emblem" aria-hidden="true">
                  <GameIcon app={app}>{app.name.trim().charAt(0).toUpperCase() || '?'}</GameIcon>
                </span>
                <span className="row-body">
                  <span className="row-name">{app.name}</span>
                </span>
              </button>
            )
          })}

        <div className="sb-settings-slot" role="presentation">
          <button
            type="button"
            className="game-row sb-collection"
            role="option"
            aria-selected={collectionActive}
            title={size.collapsed ? t('sidebar.collection') : undefined}
            data-section="games"
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') playSettingsIcon(event.currentTarget)
            }}
            onClick={(event) => {
              playSettingsIcon(event.currentTarget)
              onCollection()
            }}
          >
            <span className="row-emblem">
              <GamepadIcon size={20} />
            </span>
            <span className="row-body">
              <span className="row-name">{t('sidebar.collection')}</span>
            </span>
          </button>
          {onDownloads && (
            <button
              type="button"
              className="game-row"
              role="option"
              aria-selected={downloadsActive}
              title={size.collapsed ? t('downloads.title') : undefined}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') replaySidebarIcon(event.currentTarget)
              }}
              onClick={(event) => {
                replaySidebarIcon(event.currentTarget)
                onDownloads()
              }}
            >
              <span className="row-emblem">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path
                    className="sb-download-tray"
                    d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
                  />
                  <path className="sb-download-arrow" d="M12 3v12m-5-5 5 5 5-5" />
                </svg>
              </span>
              <span className="row-body">
                <span className="row-name">{t('downloads.title')}</span>
              </span>
            </button>
          )}
          <button
            type="button"
            className="game-row sb-settings"
            role="option"
            aria-selected={settingsActive}
            title={size.collapsed ? t('sidebar.settings') : undefined}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') replaySidebarIcon(event.currentTarget)
            }}
            onClick={(event) => {
              replaySidebarIcon(event.currentTarget)
              onSettings()
            }}
          >
            <span className="row-emblem">
              <Icon name="settings" size={20} />
            </span>
            <span className="row-body">
              <span className="row-name">{t('sidebar.settings')}</span>
            </span>
          </button>
        </div>
      </nav>

      {/* 拖拽调宽手柄：贴在侧栏右缘；双击恢复默认宽度。收缩态只用 CSS 停用，不摘节点 */}
      <div
        ref={gripRef}
        className="sb-grip"
        title={t('sidebar.resize')}
        onPointerDown={onGripDown}
        onPointerMove={onGripMove}
        onPointerUp={onGripUp}
        onPointerCancel={onGripUp}
        onDoubleClick={onGripReset}
      />
    </aside>
  )
}
