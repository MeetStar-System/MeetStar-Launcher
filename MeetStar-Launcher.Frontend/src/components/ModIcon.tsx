import { useEffect, useRef } from 'react'
import { loadModIcon } from '../api/mods'
import Icon from './ui/Icon'
import './ModIcon.css'

/** 首次缺图时显示首字，同路径刷新失败时保留上一张可用图片。 */
export default function ModIcon<T extends { iconPath?: string | null }>({
  mod,
  name,
  wide,
}: {
  mod?: T
  name: string
  wide?: boolean
}) {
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
      if (disposed) return
      // 同路径的文件可能已被 Steam 替换，加载完成前保留旧图，避免轮询时露出首字。
      const previous = frame.querySelector('img')
      if (previous) previous.replaceWith(image)
      else frame.append(image)
    }
    async function load(iconPath: string) {
      try {
        const url = await loadModIcon(iconPath)
        if (!url) return
        if (disposed) URL.revokeObjectURL(url)
        else image.src = url
      } catch (error) {
        console.warn('读取本地图标失败', error)
      }
    }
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
      if (image.src) URL.revokeObjectURL(image.src)
    }
  }, [mod])

  const initial = name.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase()
  return (
    <span
      key={mod?.iconPath}
      className={wide ? 'mods-icon mods-icon-wide' : 'mods-icon'}
      ref={frameRef}
      aria-hidden="true"
    >
      {initial || <Icon name="puzzle" size={20} />}
    </span>
  )
}
