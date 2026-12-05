import { useEffect, useRef, useState } from 'react'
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
} from '../api/windowApi'
import { gsap } from 'gsap'
import './css/TitleBar.css'

interface TitleBarProps {
  /** 未登录/模块不可用时的按钮文案；登录后不渲染成文字 */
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
  onAccount: () => void
  onToggleTheme: () => void
}

export default function TitleBar({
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
  const brandRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // 双击拖拽区、系统贴靠都会改最大化状态；订阅后按钮图标与真实状态对齐
    let unsubscribe: (() => void) | null = null
    let cancelled = false
    void onMaximizeChanged((value) => {
      if (!cancelled) setMaximized(value)
    }).then((off) => {
      if (cancelled) off?.()
      else unsubscribe = off ?? null
    })
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [])

  // 品牌字标入场：轻微上浮 + 淡入，一次即止。
  // 用 to() 显式从起始态到终态，cleanup 里恢复内联样式：React StrictMode 下
  // effect 会双调用，gsap.from 的 immediateRender 把元素停在 opacity:0，
  // 第一次 cleanup kill 后第二次渲染就再也回不来——标题会凭空消失。
  useEffect(() => {
    const el = brandRef.current
    if (!el) return
    gsap.set(el, { y: -6, opacity: 0 })
    const anim = gsap.to(el, {
      y: 0,
      opacity: 1,
      duration: 0.45,
      ease: 'power2.out',
    })
    return () => {
      anim.kill()
      gsap.killTweensOf(el)
      gsap.set(el, { clearProps: 'y,opacity' })
    }
  }, [])

  async function onToggleMaximize() {
    setMaximized((await toggleMaximizeWindow()) === 'maximized')
  }

  return (
    // data-tauri-drag-region：Tauri 运行时据此把整条 header 当标题栏拖拽区；
    // 按钮自己有 click 处理，不会被拖拽劫持
    <header className="titlebar" data-tauri-drag-region>
      <div className="brand" ref={brandRef}>
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">MeetStar Launcher</span>
      </div>

      <div className="titlebar-right">
        <Tooltip
          content={accountAvailable ? accountTip : t('titlebar.accountUnavailable')}
          disabled={accountActive}
          side="bottom"
        >
          <button
            type="button"
            className={`title-account${accountSignedIn ? ' signed-in' : ''}`}
            aria-label={accountTip}
            onClick={onAccount}
          >
            <Avatar email={accountEmail} letter={accountInitial} size={20} muted={!accountAvailable}>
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
            className="title-theme"
            aria-label={
              theme === 'light' ? t('titlebar.switchToDark') : t('titlebar.switchToLight')
            }
            onClick={onToggleTheme}
          >
            <Icon name={theme === 'light' ? 'moon-filled' : 'sun-filled'} size={13} />
          </button>
        </Tooltip>

        {desktop && (
          <div className="win-controls">
            <button
              type="button"
              className="win-btn"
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
                  <path d="M3.2 3.2V1.2h5.6v5.6h-2" fill="none" stroke="currentColor" strokeWidth="1.1" />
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
              className="win-btn close"
              aria-label={t('titlebar.close')}
              onClick={() => void closeWindow()}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M1.4 1.4l7.2 7.2M8.6 1.4L1.4 8.6" stroke="currentColor" strokeWidth="1.1" fill="none" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
