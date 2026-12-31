import { useEffect, useRef, useState } from 'react'
import type { AppLocale } from '../../i18n'
import { useLocale } from '../../i18n/react'
import { useForceMountPresence, useNewsTurn } from '../../motion'
import Btn from '../../components/ui/Btn'
import { Skeleton } from '../../components/ui/Skeleton'
import Icon from '../../components/ui/Icon'
import { notify } from '../../components/ui/toast'
import { IpcError } from '../../api/bridge'
import { loadNews, openNews, type NewsItem } from '../../api/news'
import GameIcon from '../../components/GameIcon'
import type { LauncherApp } from '../../types'

const READ_NEWS_KEY = 'meetstar.readNews'
const NEWS_EXPANDED_KEY = 'meetstar.newsExpanded'

function readNewsExpanded(): boolean {
  try {
    return localStorage.getItem(NEWS_EXPANDED_KEY) === 'true'
  } catch (error) {
    console.warn('读取资讯展开状态失败', error)
    return false
  }
}

function readNewsHistory(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(READ_NEWS_KEY) ?? '[]')
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) return ids.slice(0, 100)
    console.warn('公告阅读记录格式错误')
  } catch (error) {
    console.warn('读取公告阅读记录失败', error)
  }
  return []
}

/** 展示当前游戏的 Steam 资讯，没有可展示的公告时区分加载、失败与空列表。 */
export default function SteamNews({
  apps,
  selected,
  lastPlayed,
  visible,
}: {
  visible: boolean
  apps: LauncherApp[]
  selected: LauncherApp | null
  lastPlayed: string | undefined
}) {
  const { t, locale } = useLocale()
  const [byLocale, setByLocale] = useState<Partial<Record<AppLocale, Map<string, NewsItem[]>>>>({})
  const byGame = byLocale[locale]
  const [pendingNews, setPendingNews] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [expanded, setExpanded] = useState(readNewsExpanded)
  const [hidden, attachNews] = useForceMountPresence(expanded, 'disclosure')
  const toggleLabel = t(expanded ? 'home.collapseNews' : 'home.expandNews')
  const [chosen, choose] = useState<string>()
  const [readIds, setReadIds] = useState(readNewsHistory)
  function markRead(gid: string) {
    if (readIds.includes(gid)) return
    const next = [gid, ...readIds].slice(0, 100)
    setReadIds(next)
    try {
      localStorage.setItem(READ_NEWS_KEY, JSON.stringify(next))
    } catch (error) {
      console.warn('保存公告阅读记录失败', error)
    }
  }
  const [now, setNow] = useState(Date.now)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const wheelTime = useRef(-Infinity)
  useEffect(() => {
    let stale = false
    let timer: number
    const games = selected ? [selected] : [...apps]
    const preferred = games.findIndex((game) => game.name === lastPlayed)
    if (preferred > 0) games.unshift(...games.splice(preferred, 1))
    async function refresh() {
      setPendingNews(true)
      let hasFailure = false
      const pending = games.values()
      function remember(name: string, items: NewsItem[]) {
        setByLocale((previous) => ({
          ...previous,
          [locale]: new Map(previous[locale]).set(name, items),
        }))
      }
      async function worker() {
        for (const game of pending) {
          if (stale) return
          try {
            const result = await loadNews(game.name, locale)
            if (!stale) remember(game.name, result)
          } catch (error) {
            if (stale) return
            const code = error instanceof IpcError ? error.code : null
            if (code === 'APP_NOT_FOUND') remember(game.name, [])
            else {
              hasFailure = true
              if (code !== 'STEAM_NEWS_UNAVAILABLE') console.warn('Steam News', error)
            }
          }
        }
      }
      // 限制游戏库批量读取的并发，上一轮结束后再计时。
      await Promise.all([worker(), worker()])
      if (!stale) {
        setNow(Date.now())
        setFailed(hasFailure)
        setPendingNews(false)
      }
      if (!stale) timer = window.setTimeout(refresh, 30 * 60 * 1000)
    }
    void refresh()
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [apps, selected, lastPlayed, locale, attempt])
  const groups = [...(byGame ?? [])]
    .filter(
      ([name, items]) =>
        items.length && (selected ? selected.name === name : apps.some((app) => app.name === name)),
    )
    .sort((a, b) => b[1][0].date - a[1][0].date)
  const index = Math.max(
    0,
    groups.findIndex(([name]) => name === (chosen ?? lastPlayed)),
  )
  const start = Math.max(0, Math.min(Math.floor(index / 7) * 7, groups.length - 7))
  const loading = pendingNews && apps.length > 0
  const { cardRef, previous, begin, cancel } = useNewsTurn(
    expanded,
    index - start,
    visible && apps.length > 0,
    groups.length > 0,
  )
  if (!apps.length) return null
  if (!groups.length)
    return loading ? (
      <section
        ref={cardRef}
        className="steam-news news-loading"
        aria-busy="true"
        aria-label={t('home.loadingNews')}
      >
        <Skeleton shape="text" width="80%" />
      </section>
    ) : (
      <section ref={cardRef} className="steam-news news-status">
        <span role="status">{t(failed ? 'home.newsFailed' : 'home.newsEmpty')}</span>
        {failed && (
          <Btn size="sm" onClick={() => setAttempt((value) => value + 1)}>
            <Icon name="refresh" size={16} />
            {t('home.retryNews')}
          </Btn>
        )}
      </section>
    )
  const [name, items] = groups[index]
  const pages = groups.filter(([game]) => game === name || game === previous)
  function turn(step: number) {
    if (!step) return
    begin(name, step)
    choose(groups[(index + step + groups.length) % groups.length][0])
  }
  return (
    <section
      ref={cardRef}
      className="steam-news"
      aria-label={t('home.news')}
      onPointerDown={(event) => {
        swiped.current = false
        if (!expanded || groups.length < 2 || !event.isPrimary || event.button !== 0) return
        swipe.current = { x: event.clientX, y: event.clientY }
        const target = event.target as Element
        target.setPointerCapture(event.pointerId)
      }}
      onPointerCancel={() => {
        swipe.current = null
      }}
      onPointerUp={(event) => {
        if (!event.isPrimary || !swipe.current) return
        const dx = event.clientX - swipe.current.x
        const dy = event.clientY - swipe.current.y
        swipe.current = null
        if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.5) return
        swiped.current = true
        turn(dx < 0 ? 1 : -1)
      }}
      onClickCapture={(event) => {
        // 横滑结束后浏览器仍会派发点击，避免误开原文。
        if (swiped.current && event.detail > 0) event.stopPropagation()
      }}
      onWheel={(event) => {
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
        if (groups.length < 2 || Math.abs(delta) < 1) return
        const now = event.timeStamp
        if (now - wheelTime.current > 300) turn(Math.sign(delta))
        wheelTime.current = now
      }}
      onKeyDown={(event) => {
        if (
          !expanded ||
          groups.length < 2 ||
          !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)
        )
          return
        event.preventDefault()
        turn(event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1)
      }}
    >
      {!hidden && (
        <div className="news-content" ref={attachNews} inert={!expanded}>
          <div className="news-stage">
            {pages.map(([game, articles]) => (
              <div key={game} data-news-motion="page" inert={game !== name}>
                <NewsPanel items={articles} onRead={markRead} />
              </div>
            ))}
          </div>
          {groups.length > 1 && (
            <div className="news-pages">
              <i className="news-marker" aria-hidden="true" />
              {groups.slice(start, start + 7).map(([game], offset) => (
                <button
                  key={game}
                  type="button"
                  aria-label={game}
                  title={game}
                  aria-current={game === name ? 'page' : undefined}
                  onClick={() => turn(start + offset - index)}
                />
              ))}
            </div>
          )}
        </div>
      )}
      <header>
        <div className="news-summary" aria-live="polite">
          <div className="news-cover">
            {pages.map(([game]) => {
              const app = apps.find((item) => item.name === game)
              if (!app) return null
              return (
                <div key={game} data-news-motion="cover" inert={game !== name} title={game}>
                  <GameIcon app={app} alt="">
                    <Icon name="device-gamepad-2" size={24} />
                  </GameIcon>
                </div>
              )
            })}
          </div>
          <div className="news-caption">
            <div className="news-track">
              <div className="news-headline" inert={expanded}>
                {pages.map(([game, articles]) => (
                  <div key={game} data-news-motion="page" inert={game !== name}>
                    <strong>{game}</strong>
                    <span title={articles[0].title}>{articles[0].title}</span>
                  </div>
                ))}
              </div>
              <div className="news-name" inert={!expanded}>
                {pages.map(([game]) => (
                  <strong key={game} data-news-motion="page" inert={game !== name} title={game}>
                    {game}
                  </strong>
                ))}
              </div>
            </div>
          </div>
          {!readIds.includes(items[0].gid) && <NewsIndicator item={items[0]} now={now} />}
        </div>
        {expanded && !selected && groups.length > 1 && (
          <>
            {[-1, 1].map((step) => (
              <button
                key={step}
                type="button"
                className="news-turn"
                aria-label={t(step < 0 ? 'home.newsPrev' : 'home.newsNext')}
                onClick={() => turn(step)}
              >
                <Icon name="chevron-right" size={15} />
              </button>
            ))}
          </>
        )}
        <button
          type="button"
          className="news-toggle"
          aria-expanded={expanded}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={() => {
            cancel()
            const next = !expanded
            setExpanded(next)
            try {
              localStorage.setItem(NEWS_EXPANDED_KEY, String(next))
            } catch (error) {
              console.warn('保存资讯展开状态失败', error)
            }
          }}
        />
      </header>
    </section>
  )
}

function NewsIndicator({ item, now }: { item: NewsItem; now: number }) {
  const { t } = useLocale()
  const age = now - item.date * 1000
  if (age < 0 || age > 7 * 86400000) return null
  return (
    <span
      className="news-dot"
      role="img"
      aria-label={t('home.newNews')}
      title={t('home.newNews')}
    />
  )
}

function NewsPanel({ items, onRead }: { items: NewsItem[]; onRead: (gid: string) => void }) {
  const { t, locale } = useLocale()
  async function read(gid: string) {
    try {
      await openNews(gid, locale)
      onRead(gid)
    } catch (error) {
      notify(
        t(
          error instanceof IpcError && error.code === 'STEAM_NEWS_OPEN_FAILED'
            ? 'error.newsError'
            : 'error.actionFailed',
        ),
        { dismissible: true },
      )
    }
  }
  return items.map((item) => (
    <button
      key={item.gid}
      type="button"
      className="news-line"
      title={item.title}
      onClick={() => void read(item.gid)}
    >
      {item.image && <NewsBanner key={item.image} image={item.image} />}
      <span className="news-details">
        <span>{item.title}</span>
        <time>
          {new Date(item.date * 1000).toLocaleDateString(locale, {
            month: '2-digit',
            day: '2-digit',
          })}
        </time>
      </span>
    </button>
  ))
}

function NewsBanner({ image }: { image: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  if (status === 'failed') return null
  return (
    <span className="news-banner">
      {status === 'loading' && <Skeleton shape="block" className="news-image-loading" />}
      <img
        onLoad={() => setStatus('ready')}
        draggable={false}
        alt=""
        src={image}
        onError={() => setStatus('failed')}
      />
    </span>
  )
}
