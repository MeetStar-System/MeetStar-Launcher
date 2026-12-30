import { useEffect, useState, type ReactNode } from 'react'
import { loadGameIcon } from '../api/bridge'
import { coverFor } from '../games/game-covers'
import type { LauncherApp } from '../types'

/** 小图标优先取 Steam 缓存，未命中或解码失败时依次使用封面和所在位置的占位符。 */
export default function GameIcon({
  app,
  alt = '',
  children,
}: {
  app: LauncherApp
  alt?: string
  children: ReactNode
}) {
  const { executablePath, name } = app
  const [icon, setIcon] = useState<{ path: string; url: string }>()
  useEffect(() => {
    let stale = false
    loadGameIcon(executablePath)
      .then((url) => {
        if (url && !stale) setIcon({ path: executablePath, url })
      })
      .catch((error) => console.warn('读取 Steam 小图标失败', error))
    return () => {
      stale = true
    }
  }, [executablePath])

  const url = icon?.path === executablePath ? icon.url : null
  const src = url ?? coverFor(name)
  if (!src) return children
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      onError={url ? () => setIcon(undefined) : undefined}
    />
  )
}
