import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon'
import type { MenuItem } from './menu-types'
import { playEnter, playExit } from '../../motion'

interface MenuProps {
  x: number
  y: number
  items: MenuItem[]
  onSelect: (id: string) => void
  onClose: () => void
}

/**
 * 上下文菜单：给游戏卡片用（右键 / 更多按钮）。
 * 定位到鼠标处，越界时收回到窗口内；点外部、Esc、窗口尺寸变化都关闭。
 * 键盘上下键在可聚焦项之间循环。
 * 入出场由 GSAP 编排：关闭时先播出场补间再真正卸载（exiting 相位）。
 */
export default function Menu({ x, y, items, onSelect, onClose }: MenuProps) {
  const elRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const [exiting, setExiting] = useState(false)
  // 渲染期不写 ref（react-hooks/refs）：useRef 初值已是最新 onClose，后续由 effect 跟进
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  function requestClose() {
    // 已在出场相位就别重复触发：第二次 Esc / 第二次点外部到达时动画还在跑
    if (exiting) return
    const el = elRef.current
    if (!el) {
      closeRef.current()
      return
    }
    setExiting(true)
    playExit(el, 'menu', { onDone: () => closeRef.current() })
  }

  useLayoutEffect(() => {
    const el = elRef.current
    if (!el) return

    // 以布局尺寸定位，避免入场缩放影响视口边界判断。
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8)),
    })

    function onDocPointerDown(event: MouseEvent) {
      if (!el?.contains(event.target as Node)) requestClose()
    }

    function focusItem(offset: number) {
      const nodes = el?.querySelectorAll<HTMLElement>('.menu-item:not([disabled])')
      if (!nodes || nodes.length === 0) return
      const current = Array.from(nodes).indexOf(document.activeElement as HTMLElement)
      const next = (current + offset + nodes.length) % nodes.length
      nodes[next].focus()
    }

    function onKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        requestClose()
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        focusItem(1)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        focusItem(-1)
      }
    }

    document.addEventListener('mousedown', onDocPointerDown, true)
    el.addEventListener('keydown', onKeydown)
    window.addEventListener('resize', requestClose)
    window.addEventListener('blur', requestClose)
    el.focus()
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown, true)
      el.removeEventListener('keydown', onKeydown)
      window.removeEventListener('resize', requestClose)
      window.removeEventListener('blur', requestClose)
    }
    // requestClose 每渲染重建，事件只挂一次；闭包里读到的 exiting/ref 都是最新值
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y])

  useLayoutEffect(() => {
    const el = elRef.current
    if (!el || exiting) return
    const tween = playEnter(el, 'menu', { delay: 0 })
    return () => {
      tween.kill()
    }
  }, [exiting])

  return createPortal(
    <div
      ref={elRef}
      className="menu"
      role="menu"
      tabIndex={-1}
      style={{
        left: pos.left,
        top: pos.top,
        transformOrigin: `${x - pos.left}px ${y - pos.top}px`,
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          requestClose()
        }
      }}
    >
      {items.map((item) => (
        // key 覆盖整个条目：分隔线与按钮同源，React 不需要额外的 Fragment key
        <div key={item.id}>
          {item.separatorBefore && <div className="menu-sep" />}
          <button
            type="button"
            className={`menu-item${item.danger ? ' danger' : ''}`}
            role="menuitem"
            disabled={item.disabled}
            onClick={() => onSelect(item.id)}
          >
            {item.icon && <Icon name={item.icon} size={14} />}
            <span>{item.label}</span>
          </button>
        </div>
      ))}
    </div>,
    document.body,
  )
}
