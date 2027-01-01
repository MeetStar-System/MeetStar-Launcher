import { Icon as IconifyIcon } from '@iconify/react'

/**
 * 图标：Tabler 子集（离线注册于 main.tsx），走 currentColor，纯 Iconify 渲染。
 * 裸名会自动补 tabler: 前缀；加新图标后跑 `node scripts/gen-icons.mjs` 重新生成子集。
 */
export default function Icon({
  name,
  size = 16,
  className,
}: {
  name: string
  size?: number
  className?: string
}) {
  const icon = name.startsWith('tabler:') ? name : `tabler:${name}`
  return (
    <IconifyIcon
      icon={icon}
      data-icon={icon.slice(7)}
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    />
  )
}
