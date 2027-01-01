import { useState } from 'react'
import type { ReactNode } from 'react'
import * as RadixTooltip from '@radix-ui/react-tooltip'
import { playEnter } from '../../motion'
import './Tooltip.css'

function revealTip(node: HTMLDivElement | null) {
  if (!node) return
  const tween = playEnter(node, 'tooltip')
  return () => {
    tween.kill()
  }
}

interface TooltipProps {
  content: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  /** 悬停到显示的延迟（毫秒） */
  delay?: number
  disabled?: boolean
  children: ReactNode
}

/**
 * 提示气泡：替代原生 title（原生提示有 1s 以上延迟、系统黄框、与界面脱节）。
 * 语义交给 radix（悬停/键盘聚焦触发、位置碰撞翻转、无障碍名称），
 * 视觉沿用全局 .tooltip-bubble 样式（ui.css 里 radix 侧的类名映射）。
 */
export function Tooltip({
  content,
  side = 'top',
  delay = 360,
  disabled = false,
  children,
}: TooltipProps) {
  const [open, setOpen] = useState(false)

  if (disabled || !content) {
    return <>{children}</>
  }

  return (
    <RadixTooltip.Provider delayDuration={delay} skipDelayDuration={120}>
      <RadixTooltip.Root open={open} onOpenChange={setOpen}>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            ref={revealTip}
            className="tooltip"
            side={side}
            sideOffset={6}
            collisionPadding={6}
          >
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  )
}
