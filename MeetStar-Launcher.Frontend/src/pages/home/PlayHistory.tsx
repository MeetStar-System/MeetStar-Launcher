import { useEffect, useState } from 'react'
import { gameSessions, onSessionsChanged, type GameSession } from '../../api/sessions'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import IconButton from '../../components/ui/IconButton'
import Icon from '../../components/ui/Icon'
import { Skeleton, SkeletonGroup } from '../../components/ui/Skeleton'
import './GamePreferencesView.css'

/** 用整秒显示短会话，超过一小时保留到分钟。 */
export function playTime(ms: number, t: (key: string) => string): string {
  const seconds = Math.floor(ms / 1000)
  const minutes = Math.floor(seconds / 60)
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}${t('sessions.hour')} ${minutes % 60}${t('sessions.minute')}`
    : minutes
      ? `${minutes}${t('sessions.minute')} ${seconds % 60}${t('sessions.second')}`
      : `${seconds}${t('sessions.second')}`
}

/** 按游戏读取会话，读取失败保留重试，不用空状态覆盖错误。 */
export default function PlayHistory({
  name,
  executablePath,
  version,
  steamAppId,
  onBack,
}: {
  name: string
  executablePath: string
  version: string | null | undefined
  steamAppId?: number
  onBack: () => void
}) {
  const { t, locale } = useLocale()
  const [rows, setRows] = useState<GameSession[] | null>()
  const [revision, retry] = useState(0)
  useEffect(() => {
    let active = true
    let request = 0
    let timer: number | undefined
    async function read() {
      const id = ++request
      window.clearTimeout(timer)
      try {
        const result = await gameSessions(name)
        if (!active || request !== id) return
        setRows(result)
        if (result.some((row) => row.running) && !document.hidden)
          timer = window.setTimeout(read, 10000)
      } catch (error) {
        if (active && request === id) {
          console.warn('读取游玩记录失败', error)
          setRows(null)
        }
      }
    }
    const refresh = () => {
      if (!document.hidden) void read()
    }
    const listener = onSessionsChanged((event) => {
      if (event.name === name) refresh()
    })
    void read()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      void listener.then((stop) => stop()).catch(console.warn)
    }
  }, [name, revision])
  const lastPlayed = rows?.find((row) => row.endedAt !== null)?.endedAt
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <section className="game-preferences play-history">
      <header className="preferences-heading">
        <IconButton label={t('gamePreferences.back')} icon="chevron-left" onClick={onBack} />
        <h1 className="page-title">{t('sessions.title')}</h1>
        <span className="preferences-game">{name}</span>
      </header>
      <dl className="preferences-panel history-summary game-info">
        <div>
          <dt>{t('sessions.version')}</dt>
          <dd>
            {version === undefined ? (
              <Skeleton shape="text" />
            ) : (
              version || t('sessions.versionUnknown')
            )}
          </dd>
        </div>
        {!!steamAppId && (
          <div>
            <dt>{t('sessions.appId')}</dt>
            <dd>{steamAppId}</dd>
          </div>
        )}
        <div className="game-info-path">
          <dt>{t('sessions.path')}</dt>
          <dd className="selectable">{executablePath}</dd>
        </div>
      </dl>
      <h2 className="settings-section-title">{t('sessions.history')}</h2>
      {rows === undefined ? (
        <SkeletonGroup shapes={['title', 'card', 'card']} />
      ) : rows === null ? (
        <div role="alert">
          {t('sessions.failed')}{' '}
          <Btn
            onClick={() => {
              setRows(undefined)
              retry((x) => x + 1)
            }}
          >
            {t('sessions.retry')}
          </Btn>
        </div>
      ) : !rows.length ? (
        <div className="history-empty">
          <Icon name="history" size={32} />
          <strong>{t('sessions.empty')}</strong>
          <p>{t('sessions.intro')}</p>
        </div>
      ) : (
        <>
          <dl className="preferences-panel history-summary">
            <div>
              <dt>{t('sessions.total')}</dt>
              <dd>
                {playTime(
                  rows.reduce((sum, row) => sum + row.durationMs, 0),
                  t,
                )}
              </dd>
            </div>
            <div>
              <dt>{t('sessions.last')}</dt>
              <dd>{lastPlayed != null ? date.format(lastPlayed) : '—'}</dd>
            </div>
            <div>
              <dt>{t('sessions.count')}</dt>
              <dd>{rows.length}</dd>
            </div>
          </dl>
          {rows.map((row) => (
            <article key={row.startedAt} className="preferences-panel">
              <div className="history-total">
                <strong>{date.format(row.startedAt)}</strong>
                <span>{playTime(row.durationMs, t)}</span>
              </div>
              {row.running ? (
                <p>{t('sessions.running')}</p>
              ) : !row.endedAt ? (
                <p>{t('sessions.interrupted')}</p>
              ) : (
                <>
                  {row.exitCode !== 0 && (
                    <p>
                      {t('sessions.code')} {row.exitCode}
                    </p>
                  )}
                  <p>
                    {row.sync === 'synced'
                      ? row.achievements.length
                        ? t('sessions.earned')
                        : t('sessions.none')
                      : t(`sessions.${row.sync}`)}
                  </p>
                  {row.achievements.map((item) => (
                    <div className="history-total" key={item.id}>
                      <span>{item.title || item.id}</span>
                      <small>{date.format(item.unlockedAt)}</small>
                    </div>
                  ))}
                </>
              )}
            </article>
          ))}
        </>
      )}
    </section>
  )
}
