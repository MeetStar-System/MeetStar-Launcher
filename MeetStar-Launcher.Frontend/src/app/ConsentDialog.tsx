import { useRef, useState } from 'react'
import { closeWindow } from '../api/windowApi'
import { hasHost } from '../api/ipc'
import Btn from '../components/ui/Btn'
import Icon from '../components/ui/Icon'
import ModalDialog from '../components/ui/ModalDialog'
import { useLocale } from '../i18n/react'
import './ConsentDialog.css'

/** 首次确认和关于页共用只读协议，关闭后焦点回到查看入口。 */
export function LauncherAgreement() {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const origin = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Btn
        ref={origin}
        variant="ghost"
        className="launcher-agreement"
        data-dialog-cancel
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="file-text" />
        {t('consent.view')}
      </Btn>
      <ModalDialog
        open={open}
        width={520}
        originRef={origin}
        title={t('consent.launcherTitle')}
        onClose={() => setOpen(false)}
        footer={
          <Btn data-dialog-cancel onClick={() => setOpen(false)}>
            {t('common.close')}
          </Btn>
        }
      >
        <p>{t('consent.local')}</p>
        <p>{t('consent.changes')}</p>
        <p>{t('consent.online')}</p>
      </ModalDialog>
    </>
  )
}

/** 仅主动同意后启动服务，拒绝或关闭时退出桌面端。 */
export default function ConsentDialog({ onAccept }: { onAccept: () => void }) {
  const { t, locale, setLocale } = useLocale()
  const [exitFailed, setExitFailed] = useState(false)

  function decline() {
    if (!hasHost()) return setExitFailed(true)
    void closeWindow().catch(() => setExitFailed(true))
  }

  return (
    <ModalDialog
      open
      width={520}
      title={t('consent.question')}
      onClose={decline}
      footer={
        <>
          <Btn variant="ghost" onClick={() => setLocale(locale === 'zh-CN' ? 'en-US' : 'zh-CN')}>
            {t('consent.switchLanguage')}
          </Btn>
          <Btn onClick={decline}>{t('consent.exit')}</Btn>
          <Btn variant="primary" onClick={onAccept}>
            {t('consent.accept')}
          </Btn>
        </>
      }
    >
      <LauncherAgreement />
      {exitFailed && <p role="alert">{t('consent.exitError')}</p>}
    </ModalDialog>
  )
}
