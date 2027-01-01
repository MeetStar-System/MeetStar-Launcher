import { useLabelWidth, useLayoutMotion } from '../../motion'
import Count from './Count'
import Icon from './Icon'
import './Segmented.css'

function SegmentCount({ value }: { value: number }) {
  const width = useLabelWidth(String(value))
  return (
    <span className="segment-count" data-size={value} ref={width}>
      <Count value={value} />
    </span>
  )
}

interface SegmentedOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
  icon?: string
  count?: number
}

interface SegmentedProps<T extends string> {
  variant?: 'default' | 'tabs'
  disabled?: boolean
  value: T
  options: readonly SegmentedOption<T>[]
  label: string
  onChange: (value: T) => void
}

/** 等宽选项用 CSS 定位滑块，页签按内容排版，选中底板跟随实际位置移动。 */
export default function Segmented<T extends string>({
  variant = 'default',
  disabled,
  value,
  options,
  label,
  onChange,
}: SegmentedProps<T>) {
  const isTabs = variant === 'tabs'
  const track = useLayoutMotion(isTabs, '.segment-indicator')
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )

  const trackStyle = {
    '--seg-count': String(options.length),
    '--seg-index': String(index),
  } as React.CSSProperties

  return (
    <div
      ref={track}
      className="segmented"
      data-variant={variant}
      role="radiogroup"
      aria-label={label}
      style={isTabs ? undefined : trackStyle}
    >
      {!isTabs && <span className="segmented-thumb" aria-hidden="true" />}
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          disabled={disabled || option.disabled}
          value={option.value}
          tabIndex={isTabs ? (option.value === value ? 0 : -1) : undefined}
          onKeyDown={
            isTabs
              ? (event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                  event.preventDefault()
                  const buttons = Array.from(
                    event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                      'button:enabled',
                    ),
                  )
                  const next =
                    buttons[
                      (buttons.indexOf(event.currentTarget) +
                        (event.key === 'ArrowRight' ? 1 : -1) +
                        buttons.length) %
                        buttons.length
                    ]
                  next.focus()
                  next.click()
                }
              : undefined
          }
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {isTabs && option.value === value && (
            <span className="segment-indicator" data-layout-key="selection" aria-hidden="true" />
          )}
          {option.icon && <Icon name={option.icon} size={18} />}
          {option.label}
          {option.count !== undefined && <SegmentCount value={option.count} />}
        </button>
      ))}
    </div>
  )
}
