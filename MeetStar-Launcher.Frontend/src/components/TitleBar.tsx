import { useEffect, useLayoutEffect, useState } from 'react'
import { playTitleIcon } from '../motion'
import { useLocale } from '../i18n/react'
import Avatar from './ui/Avatar'
import Icon from './ui/Icon'
import { Tooltip } from './ui/Tooltip'
import { isDesktop } from '../api/bridge'
import {
  minimizeWindow,
  toggleMaximizeWindow,
  closeWindow,
  onMaximizeChanged,
  startDraggingWindow,
} from '../api/windowApi'
import './TitleBar.css'

interface TitleBarProps {
  /** 未登录/模块不可用时的按钮文案；登录后不渲染成文字 */
  systemFrame: boolean
  radius: number | null
  accountLabel: string
  /** 悬停提示与无障碍名称，登录后是头像按钮唯一的文字出口 */
  accountTip: string
  accountAvailable: boolean
  accountSignedIn: boolean
  /** 账户邮箱：只用于拼头像哈希，不渲染成文字 */
  accountEmail?: string | null
  accountInitial: string
  accountActive: boolean
  theme: 'light' | 'dark'
  onAccount: (origin: HTMLButtonElement) => void
  onToggleTheme: (origin: HTMLButtonElement) => void
}

export default function TitleBar({
  systemFrame,
  radius,
  accountLabel,
  accountTip,
  accountAvailable,
  accountSignedIn,
  accountEmail,
  accountInitial,
  accountActive,
  theme,
  onAccount,
  onToggleTheme,
}: TitleBarProps) {
  const { t } = useLocale()
  const [maximized, setMaximized] = useState(false)
  const desktop = isDesktop()
  const [fullscreen, setFullscreen] = useState(false)
  useLayoutEffect(() => {
    if (radius === null) return
    const effectiveRadius = maximized || fullscreen ? 0 : radius
    const root = document.documentElement
    root.style.setProperty('--window-radius', `${effectiveRadius}px`)
    // border-box 沿用连续曲线，inset(round) 会把超椭圆再次裁成圆弧。
    if (effectiveRadius) {
      document.body.style.clipPath = globalThis.CSS?.supports?.('corner-shape', 'squircle')
        ? 'border-box'
        : `inset(0 round ${effectiveRadius}px)`
    }
    return () => {
      root.style.removeProperty('--window-radius')
      document.body.style.removeProperty('clip-path')
    }
  }, [radius, maximized, fullscreen])
  useEffect(() => {
    // 双击拖拽区、系统贴靠都会改最大化状态；订阅后按钮图标与真实状态对齐
    let unsubscribe: (() => void) | null = null
    let cancelled = false
    void onMaximizeChanged((value, full) => {
      if (cancelled) return
      setMaximized(value)
      setFullscreen(full)
    }).then((off) => {
      if (cancelled) off?.()
      else unsubscribe = off ?? null
    })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [])

  async function onToggleMaximize() {
    setMaximized((await toggleMaximizeWindow()) === 'maximized')
  }

  /**
   * 标题栏拖拽。不依赖 data-tauri-drag-region：Tauri 注入的 drag.js 跑在隔离世界，
   * 它发出的 start_dragging 与主世界 IPC 不同源，实机按不住窗口。
   * 这里在主世界直接调用，且必须在 mousedown 同步栈内发起（平台实现要求按键仍按下）。
   * 双击最大化另由 onDoubleClick 处理，与拖拽互斥。
   */
  function onTitlebarMouseDown(event: React.MouseEvent<HTMLElement>) {
    if (event.button !== 0) return
    // 按钮/链接等可交互元素自己处理点击，不抢作拖拽区
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, input, select, textarea, label')) return
    void startDraggingWindow()
  }

  return (
    <header
      className="titlebar"
      data-system-frame={systemFrame || undefined}
      onMouseDown={systemFrame ? undefined : onTitlebarMouseDown}
      onDoubleClick={(event) => {
        if (systemFrame) return
        const target = event.target as HTMLElement | null
        if (target?.closest('button, a, input, select, textarea, label')) return
        void onToggleMaximize()
      }}
    >
      <div
        className="titlebar-right"
        onPointerOver={(event) => {
          if (event.pointerType !== 'mouse' || !(event.target instanceof Element)) return
          const button = event.target.closest('button')
          if (
            button &&
            !(event.relatedTarget instanceof Node && button.contains(event.relatedTarget))
          )
            playTitleIcon(button)
        }}
        onFocus={(event) => {
          if (event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible'))
            playTitleIcon(event.target)
        }}
      >
        <Tooltip content={accountTip} disabled={accountActive} side="bottom">
          <button
            type="button"
            className={`title-account${accountSignedIn ? ' signed-in' : ''}`}
            data-action="account"
            aria-label={accountTip}
            aria-expanded={accountActive}
            aria-controls="account-drawer"
            onClick={(event) => onAccount(event.currentTarget)}
          >
            <Avatar
              email={accountEmail}
              letter={accountInitial}
              size={20}
              muted={!accountAvailable}
            >
              <Icon name="user" size={11} />
            </Avatar>
            {/* 登录后只留头像：胶囊再宽就要挤掉窗口按钮，头像已经足够指认账户 */}
            {!accountSignedIn && <span className="account-text">{accountLabel}</span>}
          </button>
        </Tooltip>

        <Tooltip
          content={theme === 'light' ? t('titlebar.darkTheme') : t('titlebar.lightTheme')}
          side="bottom"
        >
          <button
            type="button"
            data-action={theme === 'light' ? 'moon' : 'sun'}
            className="title-theme"
            aria-label={
              theme === 'light' ? t('titlebar.switchToDark') : t('titlebar.switchToLight')
            }
            onClick={(event) => onToggleTheme(event.currentTarget)}
          >
            <Icon name="moon-filled" size={13} className="title-theme-icon title-theme-icon-moon" />
            <Icon name="sun-filled" size={13} className="title-theme-icon title-theme-icon-sun" />
          </button>
        </Tooltip>

        {desktop && !systemFrame && (
          <div className="win-controls">
            <button
              type="button"
              className="win-btn"
              data-action="minimize"
              aria-label={t('titlebar.minimize')}
              onClick={() => void minimizeWindow()}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M1 5h8" stroke="currentColor" strokeWidth="1.1" fill="none" />
              </svg>
            </button>
            <button
              type="button"
              className="win-btn"
              data-action={maximized ? 'restore' : 'maximize'}
              aria-label={maximized ? t('titlebar.restore') : t('titlebar.maximize')}
              onClick={() => void onToggleMaximize()}
            >
              {maximized ? (
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <rect
                    x="1.2"
                    y="3.2"
                    width="5.6"
                    height="5.6"
                    rx="0.6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                  <path
                    d="M3.2 3.2V1.2h5.6v5.6h-2"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                </svg>
              ) : (
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <rect
                    x="1.2"
                    y="1.2"
                    width="7.6"
                    height="7.6"
                    rx="0.6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.1"
                  />
                </svg>
              )}
            </button>
            <button
              type="button"
              data-action="close"
              className="win-btn close"
              aria-label={t('titlebar.close')}
              onClick={() => void closeWindow()}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path
                  d="M1.4 1.4l7.2 7.2M8.6 1.4L1.4 8.6"
                  stroke="currentColor"
                  strokeWidth="1.1"
                  fill="none"
                />
              </svg>
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
