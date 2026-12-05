import type { ButtonHTMLAttributes, ReactNode } from 'react'

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  children?: ReactNode
}

/**
 * 按钮：样式全部来自 ui.css 的 .btn，这里只负责把 variant/size 映射成类名。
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
