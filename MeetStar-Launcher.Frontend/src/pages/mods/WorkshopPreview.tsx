import { useEffect, useRef, useState } from 'react'
import { loadWorkshopPreview, type WorkshopItem } from '../../api/mods'
import { Skeleton } from '../../components/ui/Skeleton'

/** 卡片与详情共享受限图片读取，下载失败时显示标题首字。 */
export default function WorkshopPreview({ item }: { item: WorkshopItem }) {
  const frame = useRef<HTMLSpanElement>(null)
  const url = item.preview
  const [src, setSrc] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    const element = frame.current
    if (!url || !element) return
    let disposed = false
    let objectUrl: string | undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        void loadWorkshopPreview(url)
          .then((value) => {
            if (disposed) {
              URL.revokeObjectURL(value)
              return
            }
            objectUrl = value
            setSrc(value)
          })
          .catch((error) => {
            if (disposed) return
            setStatus('failed')
            console.warn('工坊预览图读取失败', error)
          })
      },
      { rootMargin: '120px' },
    )
    observer.observe(element)
    return () => {
      disposed = true
      observer.disconnect()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [url])
  return (
    <span ref={frame} className="workshop-preview" aria-hidden="true">
      {(!url || status === 'failed') && Array.from(item.title)[0]}
      {url && status === 'loading' && <Skeleton shape="block" height="100%" />}
      {src && status !== 'failed' && (
        <img
          alt=""
          src={src}
          onLoad={() => setStatus('ready')}
          onError={() => setStatus('failed')}
        />
      )}
    </span>
  )
}
