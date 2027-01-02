import ModalDialog from '../../components/ui/ModalDialog'
import { useRef, useState } from 'react'
import Btn from '../../components/ui/Btn'
import { useLocale } from '../../i18n/react'

export function ConfirmAction({
  label,
  description,
  disabled,
  onConfirm,
}: {
  label: string
  description: string
  disabled: boolean
  onConfirm: () => void
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)
  return (
    <>
      <Btn ref={trigger} disabled={disabled} variant="danger-outline" onClick={() => setOpen(true)}>
        {label}
      </Btn>
      <ModalDialog
        compact
        open={open}
        originRef={trigger}
        returnFocusRef={trigger}
        title={label}
        tone="danger"
        onClose={close}
        footer={
          <>
            <Btn onClick={close}>{t('common.cancel')}</Btn>
            <Btn
              variant="danger"
              disabled={disabled}
              onClick={() => {
                close()
                onConfirm()
              }}
            >
              {label}
            </Btn>
          </>
        }
      >
        {description}
      </ModalDialog>
    </>
  )
}

export function Contents({
  name,
  mods,
  available,
  previous,
}: {
  name: string
  mods: string[]
  available?: Map<string, string>
  previous?: { name: string; mods: string[] }
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  function list(title: string, ids: string[]) {
    return (
      <div>
        <strong>{title}</strong>
        <ol>
          {ids.map((id) => (
            <li key={id}>{available?.get(id) ?? id}</li>
          ))}
        </ol>
      </div>
    )
  }
  return (
    <>
      <Btn ref={trigger} onClick={() => setOpen(true)}>
        {t('collections.contents')}
      </Btn>
      <ModalDialog
        open={open}
        title={t('collections.contents')}
        originRef={trigger}
        returnFocusRef={trigger}
        width={previous ? 720 : 480}
        onClose={() => setOpen(false)}
      >
        <div className="collection-fields collection-order">
          {previous && list(previous.name, previous.mods)}
          {list(name, mods)}
        </div>
      </ModalDialog>
    </>
  )
}
