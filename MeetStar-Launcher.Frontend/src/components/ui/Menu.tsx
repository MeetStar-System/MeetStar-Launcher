import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon'
import type { MenuItem } from './menu-types'

interface MenuProps {
  x: number
  y: number
  items: MenuItem[]
  onSelect: (id: string) => void
  onClose: () => void
}

/**
 * 上下文菜单（React 版）：给游戏卡片用（右键 / 更多按钮）。
 * 定位到鼠标处，越界时收回到窗口内；点外部、Esc、窗口尺寸变化都关闭。
 * 键盘上下键在可聚焦项之间循环。
 */
export default function Menu({ x, y, items, onSelect, onClose }: MenuProps) {
  const elRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const el = elRef.current
    if (!el) return

    // 首帧后按真实尺寸收进视口
    const rect = el.getBoundingClientRect()
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
    })

    function onDocPointerDown(event: MouseEvent) {
      if (!el?.contains(event.target as Node)) closeRef.current()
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
        closeRef.current()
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
    window.addEventListener('resize', closeRef.current)
    window.addEventListener('blur', closeRef.current)
    el.focus()
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown, true)
      el.removeEventListener('keydown', onKeydown)
      window.removeEventListener('resize', closeRef.current)
      window.removeEventListener('blur', closeRef.current)
    }
  }, [x, y])

  return createPortal(
    <div
      ref={elRef}
      className="menu"
      role="menu"
      tabIndex={-1}
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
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
