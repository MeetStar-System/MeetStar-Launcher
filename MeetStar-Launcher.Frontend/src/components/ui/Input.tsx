import type { InputHTMLAttributes } from 'react'

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** 校验态：true 时 aria-invalid 生效，样式走 ui.css 的 [aria-invalid] 规则 */
  invalid?: boolean
}

/**
 * 单行文本输入：受控 value/onChange 由调用方持有，校验态通过 invalid 传入。
 * 结构相关的属性（id、autocomplete、aria-describedby）透传落到 input 上。
 */
export default function Input({ invalid = false, className, ...rest }: InputProps) {
  return (
    <input
      className={className ? `input ${className}` : 'input'}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  )
}
