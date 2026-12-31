import { useEffect, useState } from 'react'
import { useLocale } from '../../i18n/react'
import homeQuotesEn from '../../i18n/locales/homeQuotes.en-US.txt?raw'
import homeQuotesZh from '../../i18n/locales/homeQuotes.zh-CN.txt?raw'
import { projectOpen } from '../../api/gamePreferences'
import Icon from '../../components/ui/Icon'
import { notify } from '../../components/ui/toast'
import { IpcError } from '../../api/bridge'
import { greetingPeriod } from './homeGreeting'
import HomeTypedText from './HomeTypedText'

const quotesByLocale = {
  'zh-CN': homeQuotesZh.trim().split(/\r?\n/),
  'en-US': homeQuotesEn.trim().split(/\r?\n/),
}

function homeQuoteForDate(now: Date, homeQuotes: string[]): string {
  // 用本地年月日计算日序，夏令时不会影响轮换顺序。
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000
  const index = ((day % homeQuotes.length) + homeQuotes.length) % homeQuotes.length
  return homeQuotes[index] ?? ''
}

/** 展示首次访问提示或问候语，存储不可用时按启动记录判断。 */
export default function HomeWelcome({ name, hasHistory }: { name: string; hasHistory: boolean }) {
  const { t, locale } = useLocale()
  const [first] = useState(() => {
    try {
      return !hasHistory && localStorage.getItem('meetstar.homeVisited') === null
    } catch {
      return !hasHistory
    }
  })
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    try {
      localStorage.setItem('meetstar.homeVisited', '1')
    } catch {
      // 存储不可用时仍显示当前访问的问候。
    }
    let timer: number
    function refresh() {
      window.clearTimeout(timer)
      const current = new Date()
      setNow(current)
      timer = window.setTimeout(
        refresh,
        (60 - current.getMinutes()) * 60000 -
          current.getSeconds() * 1000 -
          current.getMilliseconds(),
      )
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const period = greetingPeriod(now.getHours())
  const date = now.toLocaleDateString(locale, { month: 'long', day: 'numeric', weekday: 'long' })
  const quote = homeQuoteForDate(now, quotesByLocale[locale])
  return (
    <>
      <div className="home-welcome">
        <strong>
          {first
            ? t('home.firstWelcome')
            : t('home.greeting', {
                time: t(`home.${period}`),
                name: name || t('home.welcomeBack'),
              })}
        </strong>
        <span>{first ? t('home.firstHint') : name ? t('home.welcomeBack') : date}</span>
      </div>
      <HomeTypedText text={quote} className="home-quote" lang={locale} title={quote} isSlow />
      <div className="home-links">
        {(['github', 'issues'] as const).map((key) => (
          <button
            type="button"
            className="icon-btn"
            key={key}
            title={t(`home.${key}`)}
            aria-label={t(`home.${key}`)}
            onClick={() =>
              void projectOpen(key).catch((error) =>
                notify(
                  t(
                    error instanceof IpcError && error.code === 'PROJECT_OPEN_FAILED'
                      ? 'error.linkError'
                      : 'error.actionFailed',
                  ),
                  { dismissible: true },
                ),
              )
            }
          >
            <Icon name={key === 'github' ? 'brand-github' : 'message-report'} size={19} />
          </button>
        ))}
      </div>
    </>
  )
}
