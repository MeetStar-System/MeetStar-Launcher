import { useEffect, useRef } from 'react'
import { useLocale } from '../../i18n/react'
import { notify } from '../../components/ui/toast'

/** 后台刷新连续失败时只提醒一次，恢复成功后允许再次提醒。 */
export function useModErrorNotice(game: string, message: string | null): void {
  const { t } = useLocale()
  const shown = useRef<string | null>(null)
  useEffect(() => {
    const key = message ? JSON.stringify([game, message]) : null
    if (message && shown.current !== key)
      notify(message, {
        tone: 'error',
        dismissible: true,
        action: {
          label: t('diag.title'),
          run: () => window.dispatchEvent(new CustomEvent('msl-diagnostics', { detail: game })),
        },
      })
    shown.current = key
  }, [game, message, t])
}
