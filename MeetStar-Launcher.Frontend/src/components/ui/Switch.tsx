import * as RadixSwitch from '@radix-ui/react-switch'

interface SwitchProps {
  label: string
  checked: boolean
  onCheckedChange: (value: boolean) => void
  disabled?: boolean
}

/**
 * 开关：radix 语义（role="switch" + 键盘空格/回车触发），
 * 视觉沿用全局 .switch 样式（ui.css 里 radix 侧的 data-state 映射）。
 */
export default function Switch({ label, checked, onCheckedChange, disabled }: SwitchProps) {
  return (
    <RadixSwitch.Root
      className="switch"
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      disabled={disabled}
      style={disabled ? { opacity: 0.45, pointerEvents: 'none' } : undefined}
    />
  )
}
