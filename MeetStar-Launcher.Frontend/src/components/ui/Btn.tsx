import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import './Btn.css'

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>
  variant?: 'default' | 'primary' | 'ghost' | 'danger' | 'danger-outline'
  size?: 'sm' | 'md' | 'lg'
  children?: ReactNode
}

/**
 * 按钮将 variant 和 size 映射为公共样式类。
 * 其余属性（title、onClick、disabled、aria-*）原样落到 <button> 上。
 */
export default function Btn({
  variant = 'default',
  size = 'md',
  className,
  children,
  ...rest
}: BtnProps) {
  const classes = [
    'btn',
    variant === 'default' ? '' : `btn-${variant}`,
    size === 'md' ? '' : `btn-${size}`,
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <button type="button" className={classes} {...rest}>
      {children}
    </button>
  )
}
