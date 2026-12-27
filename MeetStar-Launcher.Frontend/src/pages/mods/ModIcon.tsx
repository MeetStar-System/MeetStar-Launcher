import { useEffect, useRef } from 'react'
import { loadModIcon } from '../../api/mods'
import Icon from '../../components/ui/Icon'
import type { InstalledMod } from '../../types'

/** 按可视范围读取本机头像，缺图或解码失败时保留首字。 */
export default function ModIcon({ mod, name }: { mod?: InstalledMod; name: string }) {
  const frameRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const frame = frameRef.current
    const path = mod?.iconPath
    if (!frame || !path) return
    let disposed = false
    const image = new Image()
    image.alt = ''
    image.draggable = false
    image.onload = () => {
      if (!disposed) frame.append(image)
    }
    async function load(iconPath: string) {
      try {
        const url = await loadModIcon(iconPath)
        if (!url) return
        if (disposed) URL.revokeObjectURL(url)
        else image.src = url
      } catch (error) {
        console.warn('读取模组图标失败', error)
      }
    }
    // 模组扫描会创建新条目，即使路径相同也需要重读已替换的图片。
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void load(path)
      },
      { rootMargin: '160px' },
    )
    observer.observe(frame)
    return () => {
      disposed = true
      observer.disconnect()
      image.remove()
      if (image.src) URL.revokeObjectURL(image.src)
    }
  }, [mod])

  const initial = name.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase()
  return (
    <span className="mods-icon" ref={frameRef} aria-hidden="true">
      {initial || <Icon name="puzzle" size={20} />}
    </span>
  )
}
