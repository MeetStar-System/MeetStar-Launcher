import Slider from '../../components/ui/Slider'
import { useRef, useState } from 'react'
import Icon from '../../components/ui/Icon'
import Input from '../../components/ui/Input'
import ModalDialog from '../../components/ui/ModalDialog'
import { useLocale } from '../../i18n/react'
import { DEFAULT_ACCENT, normalizeAccent, readableInk } from '../../appearance/theme'

const swatches = [
  '#f6b7bd',
  '#ffbf96',
  '#f5d47d',
  '#bddd8e',
  '#7bdac1',
  '#83d9eb',
  '#a1c5ff',
  '#b7b6ff',
  '#dcb3f4',
  '#f6add2',
  '#e96271',
  '#f58c47',
  '#e4b32c',
  '#85bd48',
  '#32b694',
  '#38b8da',
  '#5993ef',
  '#8983e2',
  '#bb75db',
  '#e765ac',
  '#c53747',
  '#d15d21',
  '#b58315',
  '#559229',
  '#148568',
  '#1485a6',
  '#3168c6',
  '#6056bd',
  '#9348b3',
  '#bd357c',
  '#ffffff',
  '#e1e4e9',
  '#bfc5cf',
  '#9ca5b3',
  '#778190',
  '#596371',
  '#414956',
  '#2d3440',
  '#181c24',
  '#000000',
]

interface AccentPickerProps {
  color: string
  active: boolean
  onPreview: (color: string) => void
  onChange: (color: string) => void
}

/** 自定义强调色。仅在编辑期间保留未输完的色值，完整颜色沿用设置页的保存逻辑。 */
export default function AccentPicker({ color, active, onPreview, onChange }: AccentPickerProps) {
  const { t } = useLocale()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const title = t('settings.accent.picker')

  function editHex(text: string): void {
    setDraft(text)
    const next = normalizeAccent(text.startsWith('#') ? text : '#' + text)
    if (next !== DEFAULT_ACCENT && next !== color) onChange(next)
  }

  return (
    <>
      <button
        type="button"
        className={active ? 'accent-custom active' : 'accent-custom'}
        ref={trigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span className="accent-custom-dot" style={{ background: color }} aria-hidden="true" />
        {t('settings.accent.custom')}
      </button>
      <ModalDialog
        open={open}
        originRef={trigger}
        icon="palette"
        title={title}
        width={356}
        onClose={() => {
          setDraft(null)
          setOpen(false)
          requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
        }}
      >
        <div className="accent-palette">
          {swatches.map((hex) => (
            <button
              key={hex}
              type="button"
              style={{ background: hex, color: readableInk(hex) }}
              aria-label={t('settings.accent.use').replace('{name}', hex)}
              aria-pressed={hex === color}
              onClick={() => onChange(hex)}
            >
              {hex === color && <Icon name="check" size={15} />}
            </button>
          ))}
        </div>
        <div className="accent-channels">
          {(['red', 'green', 'blue'] as const).map((key, index) => {
            const start = index * 2 + 1
            const value = parseInt(color.slice(start, start + 2), 16)
            const withChannel = (next: number) =>
              color.slice(0, start) + next.toString(16).padStart(2, '0') + color.slice(start + 2)
            return (
              <label key={key} data-channel={key}>
                <span>{t(`settings.accent.${key}`)}</span>
                <Slider
                  label={t(`settings.accent.${key}`)}
                  max={255}
                  value={value}
                  onPreview={(next) => onPreview(withChannel(next))}
                  onCommit={(next) => onChange(withChannel(next))}
                />
                <output>{value}</output>
              </label>
            )
          })}
        </div>
        <label className="accent-hex">
          <span aria-hidden="true" style={{ background: color }} />
          {t('settings.accent.hex')}
          <Input
            value={draft ?? color.toUpperCase()}
            maxLength={7}
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => editHex(event.target.value)}
            onBlur={() => setDraft(null)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
            invalid={draft !== null && !/^#?[0-9a-f]{6}$/i.test(draft)}
          />
        </label>
      </ModalDialog>
    </>
  )
}
