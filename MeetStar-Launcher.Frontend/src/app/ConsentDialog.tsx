import { useState } from 'react'
import { closeWindow } from '../api/windowApi'
import { hasHost } from '../api/ipc'
import Btn from '../components/ui/Btn'
import Checkbox from '../components/ui/Checkbox'
import ModalDialog from '../components/ui/ModalDialog'
import { useLocale } from '../i18n/react'
import './ConsentDialog.css'

/** 未勾选时禁止继续，关闭说明退出桌面端。 */
export default function ConsentDialog({ onAccept }: { onAccept: () => void }) {
  const { t, locale, setLocale } = useLocale()
  const [checked, setChecked] = useState(false)
  const [exitFailed, setExitFailed] = useState(false)

  function decline() {
    if (!hasHost()) return setExitFailed(true)
    void closeWindow().catch(() => setExitFailed(true))
  }

  return (
    <ModalDialog
      open
      width={520}
      title={t('consent.launcherTitle')}
      onClose={decline}
      footer={
        <>
          <label className="consent-check">
            <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            {t('consent.launcherCheck')}
          </label>
          <Btn
            variant="ghost"
            onClick={() => {
              setChecked(false)
              setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')
            }}
          >
            {t('consent.switchLanguage')}
          </Btn>
          <Btn onClick={decline}>{t('consent.exit')}</Btn>
          <Btn variant="primary" disabled={!checked} onClick={onAccept}>
            {t('consent.accept')}
          </Btn>
        </>
      }
    >
      <p>{t('consent.local')}</p>
      <p>{t('consent.changes')}</p>
      <p>{t('consent.online')}</p>

      {exitFailed && <p role="alert">{t('consent.exitError')}</p>}
    </ModalDialog>
  )
}
