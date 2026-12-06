import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Ref } from 'react'
import { useLocale } from '../i18n/react'
import Icon from './ui/Icon'
import './css/Sidebar.css'

interface SidebarProps {
  /** 首页处于激活态：没有选中任何游戏且停在资料库视图 */
  homeActive: boolean
  /** 游戏库处于激活态：网格本身与游戏详情都算这一支 */
  collectionActive: boolean
  /** 设置视图处于激活态：侧栏里的设置行也会吃到滚动胶图 */
  settingsActive: boolean
  onHome: () => void
  onCollection: () => void
  onSettings: () => void
  /** 打开日志查看面板 */
  onOpenLog: () => void
  /** 打开插件管理面板 */
  onOpenPlugins: () => void
  /** 父组件用来在主区被点击时收起侧栏 */
  ref?: Ref<SidebarHandle>
}

export interface SidebarHandle {
  collapse: () => void
}

/** 侧栏只承载三个固定入口；游戏从游戏库网格进入详情，不再合占一行 */
const HOME_KEY = 'home'
const COLLECTION_KEY = 'collection'
const SETTINGS_KEY = 'settings'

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
  onHome,
  onCollection,
  onSettings,
  onOpenLog,
  onOpenPlugins,
  ref,
}: SidebarProps) {
  const { t } = useLocale()
  const [size, setSize] = useState<SavedSize>(readSize)
  const [dragging, setDragging] = useState(false)

  const listRef = useRef<HTMLElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const gripRef = useRef<HTMLDivElement>(null)
  const pillPlaced = useRef(false)
  const dragStart = useRef({ x: 0, width: 0 })

  const activeKey = settingsActive
    ? SETTINGS_KEY
    : collectionActive
      ? COLLECTION_KEY
      : homeActive
        ? HOME_KEY
        : null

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
      pill.style.opacity = '0'
      pillPlaced.current = false
      return
    }

    pill.style.height = `${target.offsetHeight}px`
    pill.style.transform = `translate3d(0, ${target.offsetTop}px, 0)`

    // 只有首次落位跳过过渡；导航切换保留过沿，胶图才会滑到新行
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
    const observer = new ResizeObserver(() => updatePill())
    observer.observe(nav)
    for (const child of Array.from(nav.children)) observer.observe(child as Element)
    return () => observer.disconnect()
  }, [updatePill])

  useEffect(() => {
    updatePill()
  }, [activeKey, size.collapsed, size.width, updatePill])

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

  function toggleCollapsed() {
    const next = { ...size, collapsed: !size.collapsed }
    setSize(next)
    persistSize(next)
  }

  const rows = [
    {
      key: HOME_KEY,
      icon: 'home',
      label: t('sidebar.home'),
      active: activeKey === HOME_KEY,
      onClick: onHome,
    },
    {
      key: COLLECTION_KEY,
      icon: 'layout-grid',
      label: t('sidebar.collection'),
      active: activeKey === COLLECTION_KEY,
      onClick: onCollection,
    },
  ]

  return (
    <aside
      className={`sidebar pane${size.collapsed ? ' collapsed' : ''}${dragging ? ' dragging' : ''}`}
      style={
        {
          '--sb-w': size.collapsed ? `${WIDTH_COLLAPSED}px` : `${size.width}px`,
        } as React.CSSProperties
      }
    >
      {/* 列表：展开开关 / 首页 / 游戏库 / 设置，全部同一套行样式，展开与收缩只差文字 */}
      <nav ref={listRef} className="sb-nav" role="listbox" aria-label={t('sidebar.nav')}>
        <div ref={pillRef} className="sb-pill" aria-hidden="true" />

        {/* 展开开关：与列表行同构（同一行高、同一徽标），两种形态观感一致 */}
        <button
          type="button"
          className="game-row sb-toggle-row"
          aria-label={size.collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          aria-expanded={!size.collapsed}
          title={size.collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          onClick={toggleCollapsed}
        >
          <span className="row-emblem">
            <Icon name="layout-sidebar" size={20} />
          </span>
          <span className="row-body">
            <span className="row-name">{t('sidebar.collapse')}</span>
          </span>
        </button>

        {rows.map((row) => (
          <button
            key={row.key}
            type="button"
            className={`game-row sb-${row.key}`}
            role="option"
            aria-selected={row.active}
            title={size.collapsed ? row.label : undefined}
            onClick={row.onClick}
          >
            <span className="row-emblem">
              <Icon name={row.icon} size={20} />
            </span>
            <span className="row-body">
              <span className="row-name">{row.label}</span>
            </span>
          </button>
        ))}

        {/* 设置、日志与插件固定在列表底部；外层只负责占位，胶图仍按内部的行定位 */}
        <div className="sb-settings-slot" role="presentation">
          <button
            type="button"
            className="game-row sb-settings"
            role="option"
            aria-selected={activeKey === SETTINGS_KEY}
            title={size.collapsed ? t('sidebar.settings') : undefined}
            onClick={onSettings}
          >
            <span className="row-emblem">
              <Icon name="settings" size={20} />
            </span>
            <span className="row-body">
              <span className="row-name">{t('sidebar.settings')}</span>
            </span>
          </button>
          <button
            type="button"
            className="game-row sb-log"
            title={size.collapsed ? t('logView.open') : undefined}
            onClick={onOpenLog}
          >
            <span className="row-emblem">
              <Icon name="info-circle" size={20} />
            </span>
            <span className="row-body">
              <span className="row-name">{t('logView.open')}</span>
            </span>
          </button>
          <button
            type="button"
            className="game-row sb-plugins"
            title={size.collapsed ? t('sidebar.plugins') : undefined}
            onClick={onOpenPlugins}
          >
            <span className="row-emblem">
              <Icon name="puzzle" size={20} />
            </span>
            <span className="row-body">
              <span className="row-name">{t('sidebar.plugins')}</span>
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
