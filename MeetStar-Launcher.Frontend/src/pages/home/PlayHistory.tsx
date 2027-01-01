import { useEffect, useState } from 'react'
import { gameSessions, onSessionsChanged, type GameSession } from '../../api/sessions'
import { readActiveMods } from '../../api/mods'
import { useForceMountPresence } from '../../motion'
import { useLocale } from '../../i18n/react'
import Count from '../../components/ui/Count'
import Btn from '../../components/ui/Btn'
import IconButton from '../../components/ui/IconButton'
import Icon from '../../components/ui/Icon'
import { Skeleton } from '../../components/ui/Skeleton'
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
  const [expanded, setExpanded] = useState(false)
  const [hidden, records] = useForceMountPresence(expanded, 'disclosure')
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
  const [mods, setMods] = useState<number | null | 'failed'>()
  useEffect(() => {
    if (!steamAppId) return
    let active = true
    let known: string | undefined
    let request = 0
    const read = () => {
      const id = ++request
      void readActiveMods(name, known)
        .then((result) => {
          if (!active || id !== request || !result) return
          known = result.revision
          setMods(result.configured ? result.entries.length : null)
        })
        .catch((error) => {
          if (!active || id !== request) return
          known = undefined
          console.warn('读取启用模组失败', error)
          setMods('failed')
        })
    }
    read()
    window.addEventListener('focus', read)
    return () => {
      window.removeEventListener('focus', read)
      active = false
    }
  }, [name, steamAppId, revision])
  const lastPlayed = rows?.find((row) => row.endedAt !== null)?.endedAt
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return (
    <section className="game-preferences play-history">
      <header className="preferences-heading">
        <IconButton label={t('gamePreferences.back')} icon="chevron-left" onClick={onBack} />
        <h1 className="page-title">{t('sessions.title')}</h1>
      </header>
      <dl className="game-metrics">
        <div className="preferences-panel">
          <dt>
            <Icon name="history" />
            {t('sessions.total')}
          </dt>
          <dd>
            {rows === undefined ? (
              <Skeleton shape="text" />
            ) : rows ? (
              <Count
                value={rows.reduce((sum, row) => sum + row.durationMs, 0)}
                format={(ms) => playTime(ms, t)}
              />
            ) : (
              '—'
            )}
          </dd>
        </div>
        <div className="preferences-panel">
          <dt>
            <Icon name="player-play-filled" />
            {t('sessions.count')}
          </dt>
          <dd>
            {rows === undefined ? (
              <Skeleton shape="text" />
            ) : rows ? (
              <Count value={rows.length} />
            ) : (
              '—'
            )}
          </dd>
        </div>
        <div className="preferences-panel">
          <dt>
            <Icon name="blocks" />
            {t('sessions.activeMods')}
          </dt>
          <dd>
            {!steamAppId || mods === 'failed' ? (
              '—'
            ) : mods === undefined ? (
              <Skeleton shape="text" />
            ) : mods === null ? (
              t('sessions.unconfigured')
            ) : (
              <Count value={mods} />
            )}
          </dd>
        </div>
        <div className="preferences-panel">
          <dt>
            <Icon name="info-circle" />
            {t('sessions.version')}
          </dt>
          <dd>
            {version === undefined ? (
              <Skeleton shape="text" />
            ) : (
              version || t('sessions.versionUnknown')
            )}
          </dd>
        </div>
      </dl>
      <section className="preferences-panel game-info">
        <h2 className="settings-section-title">{t('sessions.details')}</h2>
        <dl className="history-summary">
          <div>
            <dt>{t('sessions.last')}</dt>
            <dd>
              {rows === undefined ? (
                <Skeleton shape="text" />
              ) : lastPlayed != null ? (
                date.format(lastPlayed)
              ) : (
                '—'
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
        {(rows === null || mods === 'failed') && (
          <div role="alert">
            {rows === null ? t('sessions.failed') : t('sessions.modsFailed')}{' '}
            <Btn
              onClick={() => {
                if (rows === null) setRows(undefined)
                if (mods === 'failed') setMods(undefined)
                retry((x) => x + 1)
              }}
            >
              {t('sessions.retry')}
            </Btn>
          </div>
        )}
        {rows &&
          (!rows.length ? (
            <p className="history-empty">{t('sessions.empty')}</p>
          ) : (
            <details className="game-records" open={!hidden}>
              <summary
                aria-expanded={expanded}
                onClick={(event) => {
                  // 收起补间完成后再移除 open，避免浏览器先隐藏内容。
                  event.preventDefault()
                  setExpanded((value) => !value)
                }}
              >
                <Icon name="chevron-right" />
                {t('sessions.history')} ({rows.length})
              </summary>
              <div ref={records} inert={!expanded}>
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
              </div>
            </details>
          ))}
      </section>
    </section>
  )
}
