// Lucian UX/UI Prompt #435 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#435
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLocale } from '../../i18n/react'
import {
  playEnter,
  playExit,
  playToastMark,
  restoreToastOpacity,
  toastCountdown,
  prefersReducedMotion,
} from '../../motion'
import { useToasts, dismiss, purge, type ToastItem } from './toast'
import Btn from './Btn'
import IconButton from './IconButton'
import './ToastHost.css'

/** 全局通知栈。鼠标和键盘焦点均离开后才恢复计时。 */
export default function ToastHost() {
  const items = useToasts()
  // 主窗口有独立层叠上下文，通知与弹窗挂在同一层以显示提交错误。
  return items.length ? createPortal(<ToastStack items={items} />, document.body) : null
}

function ToastStack({ items }: { items: ToastItem[] }) {
  const { t } = useLocale()
  const host = useRef<HTMLElement>(null)
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const expanded = hover || focused
  const leave = useRef<number>(0)
  useEffect(() => () => clearTimeout(leave.current), [])

  useLayoutEffect(() => {
    const el = host.current!
    const cards = Array.from(el.children) as HTMLElement[]
    // 被队列挤出的焦点元素卸载时，浏览器可能不派发 blur。
    if (focused && document.activeElement === document.body) {
      el.querySelector<HTMLButtonElement>('.toast-layer:not([inert]) .toast-close')?.focus({
        preventScroll: true,
      })
    }
    // 实际文字可能换行，按每张卡高度展开，间隙也属于悬停区域。
    function layout() {
      // 在写入堆叠样式前一次读取高度，避免长消息补位时反复布局。
      const visible = cards
        .filter((card) => !card.hasAttribute('inert'))
        .map((card) => ({ card, size: card.offsetHeight }))
      const front = visible[0]?.size ?? 0
      let height = 0
      let depth = 0
      for (const { card, size } of visible) {
        const lift = expanded ? height : depth * 11 + front - size * (1 - depth * 0.055)
        card.style.setProperty('--lift', -lift + 'px')
        card.style.setProperty('--scale', String(expanded ? 1 : 1 - depth * 0.055))
        card.classList.toggle('is-back', !expanded && depth > 0)
        card.style.zIndex = String(3 - depth)
        height += size + 8
        depth++
      }
      const size = expanded ? height - 8 : front + (depth - 1) * 11
      el.style.height = Math.max(0, size) + 'px'
    }
    layout()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(layout)
    cards.forEach((card) => observer.observe(card))
    return () => observer.disconnect()
  }, [items, expanded, focused])

  return (
    <section
      ref={host}
      className="toast-stack"
      aria-label={t('toast.region')}
      onMouseDown={(event) => {
        if (document.activeElement?.closest('[role="dialog"]')) event.preventDefault()
      }}
      onPointerEnter={() => {
        clearTimeout(leave.current)
        setHover(true)
      }}
      onPointerLeave={() => {
        leave.current = window.setTimeout(() => setHover(false), 120)
      }}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      {items
        .slice()
        .reverse()
        .map((item) => (
          <ToastCard key={item.id} item={item} paused={expanded} />
        ))}
    </section>
  )
}

const marks = {
  success: 'm6 12.5 4 4 8-9',
  error: 'M12 5v9m0 4v.2',
  warning: 'M12 5v9m0 4v.2',
  info: 'M12 6v.2m0 5V18',
  undone: 'M9 14 4.5 9.5 9 5 M4.5 9.5h9a5.5 5.5 0 0 1 0 11H11',
}

function ToastCard({ item, paused }: { item: ToastItem; paused: boolean }) {
  const { t } = useLocale()
  const card = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  const bar = useRef<HTMLSpanElement>(null)
  const rebound = useRef<Animation | undefined>(undefined)
  const swipe = useRef({ direction: 0, velocity: 0 })
  const drag = useRef<{
    id: number
    start: number
    x: number
    time: number
    offset: number
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ message: string; tone: 'undone' | 'error' }>()
  const tone = result?.tone ?? item.tone
  const duration = result ? (tone === 'undone' ? 2000 : 6000) : item.duration
  const remaining = useRef(duration)
  const message = result?.message ?? item.message

  useLayoutEffect(() => {
    const el = card.current!
    if (item.leaving) {
      rebound.current?.cancel()
      if (prefersReducedMotion()) {
        purge(item.id)
        return
      }
      const exit = playExit(el, 'toast', { ...swipe.current, onDone: () => purge(item.id) })
      return () => {
        exit.kill()
      }
    }
    const enter = playEnter(el, 'toast')
    return () => {
      enter.kill()
    }
  }, [item.id, item.leaving])

  useLayoutEffect(() => playToastMark(mark.current!), [tone])

  useEffect(() => {
    remaining.current = duration
  }, [duration, result])
  useEffect(() => {
    if (item.leaving || busy) return
    const left = remaining.current
    const animation = toastCountdown(bar.current!, left, duration)
    if (paused) {
      animation?.pause()
      return () => animation?.cancel()
    }
    const started = performance.now()
    const timer = window.setTimeout(() => dismiss(item.id), left)
    return () => {
      clearTimeout(timer)
      animation?.cancel()
      remaining.current = Math.max(0, left - (performance.now() - started))
    }
  }, [paused, item.id, item.leaving, busy, duration, result])

  async function undo(keyboard: boolean) {
    if (!item.undo || busy || result) return
    // 禁用撤销按钮前安置键盘焦点，异步完成后保留用户当前的输入位置。
    if (keyboard && card.current?.contains(document.activeElement)) {
      card.current.querySelector<HTMLButtonElement>('.toast-close')?.focus({ preventScroll: true })
    }
    setBusy(true)
    try {
      await item.undo()
      setResult({ message: t('toast.undone'), tone: 'undone' })
    } catch (error) {
      setResult({
        message: error instanceof Error ? error.message : t('error.actionFailed'),
        tone: 'error',
      })
    } finally {
      setBusy(false)
    }
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button'))
      return
    const offset = parseFloat(getComputedStyle(event.currentTarget).translate) || 0
    drag.current = {
      offset,
      id: event.pointerId,
      start: event.clientX,
      x: event.clientX,
      time: event.timeStamp,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const point = drag.current
    if (!point || event.pointerId !== point.id) return
    const dx = point.offset + event.clientX - point.start
    if (event.timeStamp - point.time > 70) {
      point.x = event.clientX
      point.time = event.timeStamp
    }
    const el = event.currentTarget
    rebound.current?.cancel()
    rebound.current = undefined
    el.classList.add('dragging')
    el.style.translate = dx + 'px'
    el.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 320))
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    const point = drag.current
    if (!point || event.pointerId !== point.id) return
    drag.current = null
    const dx = point.offset + event.clientX - point.start
    const velocity = (event.clientX - point.x) / Math.max(1, event.timeStamp - point.time)
    const el = event.currentTarget
    if (
      el.classList.contains('dragging') &&
      event.type === 'pointerup' &&
      (Math.abs(dx) > 80 || (Math.abs(dx) > 8 && Math.abs(velocity) > 0.6))
    ) {
      swipe.current = { direction: Math.sign(Math.abs(velocity) > 0.6 ? velocity : dx), velocity }
      dismiss(item.id)
      return
    }
    if (el.classList.contains('dragging')) {
      el.classList.remove('dragging')
      el.style.translate = ''
      rebound.current = restoreToastOpacity(el)
    }
    if (event.type === 'pointerup' && item.dismissible && Math.abs(dx) < 4) dismiss(item.id)
  }

  return (
    <div className="toast-layer" inert={item.leaving}>
      <div
        ref={card}
        className="toast-card"
        data-tone={tone}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        <span ref={mark} className="toast-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path key={tone} pathLength="1" strokeDasharray="1" d={marks[tone]} />
          </svg>
        </span>
        <span className="toast-copy" role="status" aria-atomic="true" title={message}>
          {message}
        </span>
        {item.action && (
          <Btn
            size="sm"
            onClick={() => {
              dismiss(item.id)
              item.action?.run()
            }}
          >
            {item.action.label}
          </Btn>
        )}
        {item.undo && !result && (
          <Btn
            size="sm"
            disabled={busy}
            aria-busy={busy}
            onClick={(event) => {
              if (event.detail) event.currentTarget.blur()
              void undo(event.detail === 0)
            }}
          >
            {t('toast.undo')}
          </Btn>
        )}
        <IconButton
          className="toast-close"
          icon="x"
          label={t('common.close')}
          onClick={(event) => {
            if (event.detail === 0) {
              const stack = event.currentTarget.closest('.toast-stack')
              const next = Array.from(
                stack?.querySelectorAll<HTMLButtonElement>(
                  '.toast-layer:not([inert]) .toast-close',
                ) ?? [],
              ).find((button) => button !== event.currentTarget)
              next?.focus({ preventScroll: true })
            } else event.currentTarget.blur()
            dismiss(item.id)
          }}
        />
        <span className="toast-time" aria-hidden="true">
          <span ref={bar} />
        </span>
      </div>
    </div>
  )
}
