import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../../motion'
import Icon from './Icon'

/** 即时完成的操作也播完一圈。监听所属按钮，覆盖键盘和点击文字触发。 */
export default function RefreshIcon({
  busy = false,
  size = 16,
}: {
  busy?: boolean
  size?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [clicked, setClicked] = useState(false)
  useEffect(() => {
    const button = ref.current?.closest('button')
    const start = () => {
      if (
        button?.disabled ||
        button?.getAttribute('aria-busy') === 'true' ||
        prefersReducedMotion()
      )
        return
      for (const animation of ref.current?.getAnimations?.() ?? []) {
        if ('animationName' in animation && animation.animationName === 'spin')
          animation.currentTime = 0
      }
      setClicked(true)
    }
    button?.addEventListener('click', start)
    return () => button?.removeEventListener('click', start)
  }, [])
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={busy || clicked ? 'refresh-icon icon-spin' : 'refresh-icon'}
      onAnimationIteration={() => {
        if (!busy) setClicked(false)
      }}
      onAnimationEnd={() => setClicked(false)}
    >
      <Icon name="refresh" size={size} />
    </span>
  )
}
