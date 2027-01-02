import { useRef, useState } from 'react'
import { useLocale } from '../i18n/react'
import { runMemory } from '../memory'
import type { AppearanceSettings } from '../types'
import Btn from './ui/Btn'
import ModalDialog from './ui/ModalDialog'
import Select from './ui/Select'
import Switch from './ui/Switch'

type Settings = NonNullable<AppearanceSettings['memoryOptimization']>
type Choice = 'follow' | 'on' | 'off'

/** 手动执行与开启自动优化均需明确告知系统范围。 */
export default function MemorySettings({
  game,
  value = { enabled: false, games: {} },
  onChange,
}: {
  game?: string
  value?: Settings
  onChange: (settings: Settings) => void
}) {
  const { t } = useLocale()
  const [action, setAction] = useState<Choice | 'manual' | null>(null)
  const [busy, setBusy] = useState(false)
  const origin = useRef<HTMLElement | null>(null)
  if (!navigator.userAgent.includes('Windows')) return null
  const current = game && Object.hasOwn(value.games, game) ? value.games[game] : undefined
  function save(choice: Choice) {
    if (!game) {
      onChange({ ...value, enabled: choice === 'on' })
      return
    }
    const games = { ...value.games }
    if (choice === 'follow') delete games[game]
    else games[game] = choice === 'on'
    onChange({ ...value, games })
  }
  function choose(choice: Choice | 'manual') {
    if (choice === 'off' || (choice === 'follow' && !value.enabled)) {
      save(choice)
      return
    }
    origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setAction(choice)
  }
  async function confirm() {
    setAction(null)
    if (action === 'manual') {
      setBusy(true)
      try {
        await runMemory(t)
      } finally {
        setBusy(false)
      }
    } else if (action) save(action)
  }
  const title = t('memory.auto')
  return (
    <>
      {game ? (
        <div className="preference-row">
          <span>{title}</span>
          <div className="preference-controls">
            <div className="preference-value">
              <Select<Choice>
                label={title}
                value={current === undefined ? 'follow' : current ? 'on' : 'off'}
                options={[
                  {
                    value: 'follow',
                    label: t(value.enabled ? 'memory.followOn' : 'memory.followOff'),
                  },
                  { value: 'on', label: t('gamePreferences.alwaysOn') },
                  { value: 'off', label: t('gamePreferences.alwaysOff') },
                ]}
                onChange={choose}
              />
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="set-row">
            <div className="set-copy">
              <h3>{t('memory.title')}</h3>
              <p>{t('memory.hint')}</p>
            </div>
            <Btn disabled={busy} aria-busy={busy} onClick={() => choose('manual')}>
              {t(busy ? 'memory.busy' : 'memory.manual')}
            </Btn>
          </div>
          <div className="set-row">
            <div className="set-copy">
              <h3>{title}</h3>
            </div>
            <Switch
              checked={value.enabled}
              label={title}
              onCheckedChange={(checked) => choose(checked ? 'on' : 'off')}
            />
          </div>
        </>
      )}
      <ModalDialog
        open={action !== null}
        title={t('memory.title')}
        returnFocusRef={origin}
        onClose={() => setAction(null)}
        footer={
          <>
            <Btn data-dialog-cancel onClick={() => setAction(null)}>
              {t('common.cancel')}
            </Btn>
            <Btn variant="primary" onClick={confirm}>
              {t(action === 'manual' ? 'memory.manual' : 'memory.enable')}
            </Btn>
          </>
        }
      >
        <p>{t('memory.warning')}</p>
        <p className="note">{t(action === 'manual' ? 'memory.once' : 'memory.each')}</p>
      </ModalDialog>
    </>
  )
}
