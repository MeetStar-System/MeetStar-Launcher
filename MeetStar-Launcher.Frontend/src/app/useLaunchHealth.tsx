import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { runMemory } from '../memory'
import { launchHealth } from '../api/bridge'
import Btn from '../components/ui/Btn'
import ModalDialog from '../components/ui/ModalDialog'
import { useLocale } from '../i18n/react'

interface Warning {
  name: string
  incompatible?: number
  unavailable: string[]
  unchecked: boolean
}

/** 切换页面或条目时撤销本次启动意图，迟到的检查结果不会启动上一款游戏。 */
export function useLaunchHealth(
  entry: object,
  selected: string | null,
  preferences: string | null,
  page: string,
): {
  checkLaunch: (name: string, modpack?: string) => Promise<boolean>
  healthDialog: ReactElement
} {
  const { t } = useLocale()
  const generation = useRef(0)
  const resolve = useRef<((allow: boolean) => void) | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  const [warning, setWarning] = useState<Warning | null>(null)
  const [open, setOpen] = useState(false)
  function finish(allow: boolean) {
    const done = resolve.current
    resolve.current = null
    setOpen(false)
    done?.(allow)
  }
  useLayoutEffect(
    () => () => {
      generation.current++
      finish(false)
    },
    [entry, selected, preferences, page],
  )

  async function checkLaunch(name: string, modpack?: string): Promise<boolean> {
    const request = generation.current
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    let result
    try {
      result = await launchHealth(name, modpack)
    } catch (error) {
      if (request !== generation.current) return false
      throw error
    }
    if (request !== generation.current) return false
    if (result.unchecked || result.incompatible || result.unavailable.length) {
      const allowed = await new Promise<boolean>((done) => {
        resolve.current = done
        setWarning({ name, ...result })
        setOpen(true)
      })
      if (!allowed || request !== generation.current) return false
    }
    await runMemory(t, name)
    return request === generation.current
  }
  const healthDialog = (
    <ModalDialog
      open={open}
      title={t('launchHealth.title')}
      returnFocusRef={origin}
      onClose={() => finish(false)}
      footer={
        <>
          <Btn data-dialog-cancel onClick={() => finish(false)}>
            {t('common.cancel')}
          </Btn>
          <Btn variant="primary" onClick={() => finish(true)}>
            {t('launchHealth.proceed')}
          </Btn>
        </>
      }
    >
      {warning && (
        <>
          <p>
            {!!warning.incompatible && (
              <span>
                {t('launchHealth.incompatible', {
                  name: warning.name,
                  count: warning.incompatible,
                })}
                <br />
              </span>
            )}
            {(warning.unchecked || !!warning.unavailable.length) &&
              t(warning.unchecked ? 'launchHealth.unchecked' : 'launchHealth.missing', {
                name: warning.name,
                count: warning.unavailable.length,
              })}
          </p>
          {warning.unavailable.length > 0 && (
            <ul style={{ overflowWrap: 'anywhere' }}>
              {warning.unavailable.map((reference) => (
                <li key={reference}>{reference}</li>
              ))}
            </ul>
          )}
          <p className="note">{t('launchHealth.hint')}</p>
        </>
      )}
    </ModalDialog>
  )
  return { checkLaunch, healthDialog }
}
