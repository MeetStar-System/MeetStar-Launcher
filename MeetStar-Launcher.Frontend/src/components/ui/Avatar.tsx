import { useState } from 'react'
import type { ReactNode } from 'react'
import { cravatarUrl } from '../../account/avatar'
import './Avatar.css'

interface AvatarProps {
  /** 账户邮箱；为空时不发请求，直接走回退 */
  email?: string | null
  /** 图片不可用时的首字母；为空则用默认插槽 */
  letter?: string
  /** 直径（CSS 像素） */
  size?: number
  /** 账户模块不可用等情况下压暗 */
  muted?: boolean
  children?: ReactNode
}

/**
 * 账户头像：优先 Cravatar 图片，取不到时回退到首字母，再没有就渲染默认插槽（未登录的图标）。
 *
 * 三方源随时可能失败（离线、被墙、邮箱没注册头像），所以「图片」「首字」「插槽」三级都要能独立成立；
 * 图片挂了不留空框，也不许把浏览器的破图图标露出来。
 */
export default function Avatar({
  email,
  letter = '',
  size = 20,
  muted = false,
  children,
}: AvatarProps) {
  // broken 记的是「哪个邮箱的图挂了」：换账户时旧记录自动失效，图片重新给机会，
  // 无需 effect 里同步 setState（react-hooks/set-state-in-effect）
  const [brokenFor, setBrokenFor] = useState<string | null>(null)
  const broken = email != null && brokenFor === email

  // 请求尺寸按设备像素乘一次：20px 的头像在 150% 缩放的屏幕上用原尺寸请求会糊。
  // Cravatar 的 s 上限 2048，由 cravatarUrl 夹取。
  const density = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const url = broken ? null : cravatarUrl(email ?? null, size * density)
  const fontSize = `${Math.max(9, Math.round(size * 0.46))}px`

  return (
    <span
      className={`avatar${muted ? ' muted' : ''}`}
      style={{ width: `${size}px`, height: `${size}px`, fontSize }}
    >
      {url && (
        <img
          src={url}
          alt=""
          decoding="async"
          onError={() => setBrokenFor(email ?? null)}
        />
      )}
      {!url && letter}
      {!url && !letter && children}
    </span>
  )
}
