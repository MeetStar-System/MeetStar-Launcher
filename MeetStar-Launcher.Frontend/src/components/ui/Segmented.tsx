interface SegmentedOption {
  value: string
  label: string
}

interface SegmentedProps {
  value: string
  options: SegmentedOption[]
  label: string
  onChange: (value: string) => void
}

/**
 * 分段选择器：滑块位置交给 CSS（--seg-count/--seg-index 两个变量），
 * 不重排按钮；语义 role="radiogroup" 自绘，不依赖 radix 原件
 * （radix 无 Segmented，toggle-group 的语义与滑块动画不匹配）。
 */
export default function Segmented({ value, options, label, onChange }: SegmentedProps) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )

  const trackStyle = {
    '--seg-count': String(options.length),
    '--seg-index': String(index),
  } as React.CSSProperties

  return (
    <div className="segmented" role="radiogroup" aria-label={label} style={trackStyle}>
      <span className="segmented-thumb" aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
