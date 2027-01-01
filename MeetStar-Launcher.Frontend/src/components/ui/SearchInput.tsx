import { useRef } from 'react'
import { useLocale } from '../../i18n/react'
import Input from './Input'
import Icon from './Icon'
import { playButtonRipple } from '../../motion'

/** 搜索与清空走同一个受控回调，清空后保留键盘输入位置。 */
export default function SearchInput({
  label,
  value,
  onChange,
  disabled,
  className,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  disabled?: boolean
  className?: string
}) {
  const field = useRef<HTMLInputElement>(null)
  const { t } = useLocale()
  return (
    <div className={['search-field', className].filter(Boolean).join(' ')}>
      <Input
        ref={field}
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <button
        type="button"
        className="icon-btn icon-action"
        aria-label={t('mods.clearSearch')}
        aria-hidden={!value}
        disabled={disabled || !value}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          playButtonRipple(event)
          onChange('')
          field.current?.focus({ preventScroll: true })
        }}
      >
        <Icon name="x" />
      </button>
    </div>
  )
}
