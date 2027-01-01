import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { prefersReducedMotion, positionIndicator } from '../../motion'

/** 页内分区导航。标签换行或窗口缩放后重新对齐选中指示条。 */
export default function SectionNav({
  section,
  label,
  children,
}: {
  section: string
  label: string
  children: ReactNode
}) {
  const navRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const nav = navRef.current
    const indicator = indicatorRef.current
    const activeButton = nav?.querySelector<HTMLButtonElement>('button[aria-current="page"]')
    if (!nav || !indicator || !activeButton) return

    const update = () => positionIndicator(indicator, activeButton, !!indicator.dataset.ready)
    update()
    if (nav.scrollHeight > nav.clientHeight) {
      const top = activeButton.offsetTop
      const bottom = top + activeButton.offsetHeight
      if (top < nav.scrollTop || bottom > nav.scrollTop + nav.clientHeight) {
        nav.scrollTo?.({
          top: top < nav.scrollTop ? top : bottom - nav.clientHeight,
          behavior: prefersReducedMotion() ? 'instant' : 'smooth',
        })
      }
    }
    if (!indicator.dataset.ready) {
      // 首次显示时先定位，之后的分区切换才播放过渡。
      void indicator.offsetHeight
      indicator.dataset.ready = 'true'
    }

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(nav)
    for (const button of nav.querySelectorAll('button')) observer.observe(button)
    return () => observer.disconnect()
  }, [section])

  return (
    <nav data-stage-layer="tools" className="settings-nav" aria-label={label} ref={navRef}>
      <span className="settings-nav-indicator" aria-hidden="true" ref={indicatorRef} />
      {children}
    </nav>
  )
}
