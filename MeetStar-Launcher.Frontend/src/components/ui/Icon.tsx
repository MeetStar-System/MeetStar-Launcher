import { Icon as IconifyIcon } from '@iconify/react'

// 独立路径供按钮局部反馈使用。其余图标沿用离线图标集。
const parts = {
  'window-minimize': <path d="M5 12h14" />,
  'window-maximize': <rect x="5" y="5" width="14" height="14" rx="1" />,
  'window-restore': (
    <>
      <rect x="4" y="8" width="12" height="12" rx="1" />
      <path d="M8 8V4h12v12h-4" />
    </>
  ),
  folder: (
    <>
      <path d="M3 18V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9" />
      <path data-piece="flap" d="M3 10h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </>
  ),
  trash: (
    <>
      <path d="M5.5 7.5 7 20q.1 1 1.5 1h7q1.4 0 1.5-1l1.5-12.5M10 11v6m4-6v6" />
      <path data-piece="lid" d="M4 7h16M9 7V4q0-1 1-1h4q1 0 1 1v3" />
    </>
  ),
  download: (
    <>
      <path d="M4 17v2q0 2 2 2h12q2 0 2-2v-2" />
      <path data-piece="arrow" d="M12 3v12m-5-5 5 5 5-5" />
    </>
  ),
  search: (
    <>
      <path d="m15 15 6 6" />
      <circle data-piece="lens" cx="10" cy="10" r="7" />
    </>
  ),
  copy: (
    <>
      <path data-piece="back" d="M4 16Q3 16 3 14V5q0-2 2-2h9q2 0 2 1" />
      <rect data-piece="page" x="7" y="7" width="14" height="14" rx="2.5" />
    </>
  ),
}

/**
 * 图标使用 currentColor。分部动效使用独立路径，其他图标由 main.tsx 离线注册。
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
  const key = icon.slice(7)
  if (Object.hasOwn(parts, key)) {
    return (
      <svg
        data-icon={key}
        width={size}
        height={size}
        className={className}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {parts[key as keyof typeof parts]}
      </svg>
    )
  }
  return (
    <IconifyIcon
      // 齿轮来自本地集合，首帧就需要 SVG 参与游戏设置页的共享快照。
      ssr={key === 'settings'}
      icon={icon}
      data-icon={key}
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    />
  )
}
