import { useLocale } from '../i18n/react'
import { playFadeIn, useChangeTween, useEnter } from '../motion'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import { Tooltip } from './ui/Tooltip'
import { absoluteTime, fileName, parentDir, relativeTime } from '../format'
import type { LauncherApp } from '../types'
import './css/GameDetail.css'

interface GameDetailProps {
  app: LauncherApp
  launching: string | null
  /** 本应用的启动时刻，倒序 */
  history: number[]
  /** 其它游戏，按最近启动排序 */
  recent: { app: LauncherApp; at: number }[]
  onLaunch: () => void
  onEdit: () => void
  onMenu: (x: number, y: number) => void
  onSelect: (name: string) => void
}

export default function GameDetail({
  app,
  launching,
  history,
  recent,
  onLaunch,
  onEdit,
  onMenu,
  onSelect,
}: GameDetailProps) {
  const { t } = useLocale()

  const busy = launching === app.name
  const initial = app.name.trim().charAt(0).toUpperCase() || '?'
  const exeName = fileName(app.executablePath)
  const directory = parentDir(app.executablePath)
  const lastAt = history[0] ?? null
  const timesText = t('detail.times').replace('{count}', String(history.length))

  function onMore(event: React.MouseEvent) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    onMenu(rect.right - 168, rect.bottom + 4)
  }

  const riseRef = useEnter<HTMLElement>('rise')
  /** 封面换源后淡入：切游戏时 .detail 整体不重挂载，靠 src 变化触发 */
  const coverRef = useChangeTween<HTMLImageElement>(app.iconPath ?? null, (el) => playFadeIn(el, 0))
  /** 启动忙碌态出现时淡入，避免 spinner 从无到有硬切 */
  const busyRef = useChangeTween<HTMLSpanElement>(busy ? 'busy' : null, (el) => playFadeIn(el, 0))

  return (
    <article ref={riseRef} className="detail">
      <header
        className="hero"
        onContextMenu={(event) => {
          event.preventDefault()
          onMenu(event.clientX, event.clientY)
        }}
      >
        <span className="hero-emblem">
          {app.iconPath ? <img ref={coverRef} src={app.iconPath} alt="" /> : initial}
        </span>

        <div className="hero-body">
          <div className="hero-kicker">
            {lastAt ? (
              <>
                {t('detail.lastLaunch')} <b>{relativeTime(lastAt)}</b>
              </>
            ) : (
              t('detail.neverLaunched')
            )}
          </div>

          <h1 className="hero-title">{app.name}</h1>

          <div className="hero-sub">
            <span className="mono">{exeName}</span>
            {directory && <span className="dot" />}
            {directory && <span>{directory}</span>}
          </div>
        </div>

        <div className="hero-actions">
          <Btn variant="primary" size="lg" disabled={launching !== null} onClick={onLaunch}>
            {busy ? (
              <span ref={busyRef} className="detail-btn-busy">
                <span className="btn-spinner" aria-hidden="true" />
              </span>
            ) : (
              <Icon name="player-play-filled" size={12} />
            )}
            {busy ? t('detail.launching') : t('detail.play')}
          </Btn>

          <Tooltip content={t('detail.edit')} side="bottom">
            <button
              type="button"
              className="icon-btn"
              aria-label={t('detail.edit')}
              onClick={onEdit}
            >
              <Icon name="pencil" size={15} />
            </button>
          </Tooltip>

          <Tooltip content={t('detail.more')} side="bottom">
            <button
              type="button"
              className="icon-btn"
              aria-label={t('detail.moreActions')}
              onClick={onMore}
            >
              <Icon name="dots" size={15} />
            </button>
          </Tooltip>
        </div>
      </header>

      <section className="block">
        <div className="block-head">
          <h2 className="block-title">{t('detail.launchConfig')}</h2>
          <span className="spacer" />
          <span className="block-note">{exeName}</span>
        </div>

        <dl className="kv">
          <dt>{t('detail.executable')}</dt>
          <dd>{app.executablePath}</dd>

          <dt>{t('detail.arguments')}</dt>
          {app.arguments ? <dd>{app.arguments}</dd> : <dd className="muted">{t('detail.notSet')}</dd>}

          <dt>{t('detail.workingDirectory')}</dt>
          {app.workingDirectory ? (
            <dd>{app.workingDirectory}</dd>
          ) : (
            <dd className="muted">{t('detail.defaultWorkdir')}</dd>
          )}
        </dl>
      </section>

      {history.length > 0 && (
        <section className="block">
          <div className="block-head">
            <h2 className="block-title">{t('detail.history')}</h2>
            <span className="spacer" />
            <span className="block-note">{timesText}</span>
          </div>

          <ul className="history">
            {history.slice(0, 5).map((at) => (
              <li key={at}>
                <span className="mono">{absoluteTime(at)}</span>
                <span className="history-rel">{relativeTime(at)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {recent.length > 0 && (
        <section className="block">
          <div className="block-head">
            <h2 className="block-title">{t('detail.recent')}</h2>
          </div>

          <div className="recent">
            {recent.map((item) => (
              <button
                key={item.app.name}
                type="button"
                className="recent-item"
                onClick={() => onSelect(item.app.name)}
              >
                <span className="recent-emblem">
                  {item.app.iconPath ? (
                    <img src={item.app.iconPath} alt="" />
                  ) : (
                    item.app.name.trim().charAt(0).toUpperCase()
                  )}
                </span>
                <span className="recent-body">
                  <span className="recent-name">{item.app.name}</span>
                  <span className="recent-time">{relativeTime(item.at)}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </article>
  )
}
