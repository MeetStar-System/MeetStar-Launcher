import ModalDialog from '../../components/ui/ModalDialog'
import { useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import Select from '../../components/ui/Select'
import Btn from '../../components/ui/Btn'
import type { GameOptions } from '../../api/gameOptions'

export type LocalSettings = { debug: boolean | null; dlc: Record<string, boolean> }
export type SettingsEditor = { saved?: LocalSettings; save: (value: LocalSettings) => void }
type Props = SettingsEditor & { locked?: boolean; items?: GameOptions['items']; debug?: boolean }

export default function CollectionSettings({ saved, save, locked, items, debug }: Props) {
  const { t } = useLocale()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<LocalSettings>(saved ?? { debug: null, dlc: {} })
  const options = [
    { value: 'inherit', label: t('collections.inherit') },
    { value: 'on', label: t('collections.enabled') },
    { value: 'off', label: t('collections.disabled') },
  ]
  const editable = items?.filter((item) => item.enabled !== null) ?? []
  const missing = Object.keys(draft.dlc).filter((id) => !editable.some((item) => item.id === id))
  const changed =
    (saved?.debug ?? null) !== draft.debug ||
    JSON.stringify(saved?.dlc ?? {}) !== JSON.stringify(draft.dlc)
  function choice(
    label: string,
    value: boolean | null | undefined,
    update: (next: boolean | null) => void,
  ) {
    return (
      <div className="collection-status">
        <span>{label}</span>
        <Select
          label={label}
          options={options}
          disabled={locked}
          value={value == null ? 'inherit' : value ? 'on' : 'off'}
          onChange={(key) => update(key === 'inherit' ? null : key === 'on')}
        />
      </div>
    )
  }
  return (
    <>
      <Btn
        ref={trigger}
        disabled={locked}
        onClick={() => {
          setDraft(saved ?? { debug: null, dlc: {} })
          setOpen(true)
        }}
      >
        {t('collections.localSettings')}
      </Btn>
      <ModalDialog
        originRef={trigger}
        open={open}
        title={t('collections.localSettings')}
        width={580}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Btn disabled={locked} onClick={() => setDraft({ debug: null, dlc: {} })}>
              {t('collections.resetSettings')}
            </Btn>
            <Btn
              variant="primary"
              disabled={locked || !changed || !!missing.length || (!debug && draft.debug !== null)}
              onClick={() => {
                save(draft)
                setOpen(false)
              }}
            >
              {t('collections.saveSettings')}
            </Btn>
          </>
        }
      >
        <div className="collections collection-settings">
          <p>{t('collections.localHint')}</p>
          {debug &&
            choice(t('collections.debug'), draft.debug, (value) =>
              setDraft({ ...draft, debug: value }),
            )}
          {!items && <p>{t('collections.unknown')}</p>}
          {!!missing.length && (
            <p role="alert">
              {t('collections.staleDlc')} {missing.join(' · ')}
            </p>
          )}
          <div className="collection-dlc">
            {editable.map(({ id, name }) => (
              <div key={id}>
                {choice(name, draft.dlc[id], (next) => {
                  const dlc = { ...draft.dlc }
                  if (next === null) delete dlc[id]
                  else dlc[id] = next
                  setDraft({ ...draft, dlc })
                })}
              </div>
            ))}
          </div>
        </div>
      </ModalDialog>
    </>
  )
}
