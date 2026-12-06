import { useEffect, useRef } from 'react'
import { useToasts, dismiss, purge, type ToastItem } from './toast'
import { playEnter, playExit } from '../../motion'

/**
 * 提示条容器：渲染当前队列；条目点击可关闭（dismissible 时）。
 * 样式沿用 ui.css 的 .snackbar-host / .snackbar 系列。
 *
 * 入出场都由 motion.ts 统一编排：
 * - 条目首次挂载播入场（原 snackbar-in 关键帧），每条只播一次；
 * - leaving 标记触发出场补间，补间结束才 purge 移除，避免条目硬切。
 */
export default function ToastHost() {
  const toasts = useToasts()
  const itemRefs = useRef(new Map<number, HTMLDivElement>())
  // 已播过入场的 id：同一条目因列表增删重渲染时不再重播
  const enteredRef = useRef(new Set<number>())
  // 已开始出场的 id：队列在出场期间继续变化会重跑 effect，不拦会重复播补间
  const exitingRef = useRef(new Set<number>())

  // 入场：本轮新增且尚未播过的条目
  useEffect(() => {
    for (const item of toasts) {
      if (item.leaving || enteredRef.current.has(item.id)) continue
      const el = itemRefs.current.get(item.id)
      if (!el) continue
      enteredRef.current.add(item.id)
      playEnter(el, 'toast')
    }
  })

  // 出场：leaving 条目播完补间再 purge；ref 缺失（已卸载）时直接移除
  useEffect(() => {
    for (const item of toasts) {
      if (!item.leaving) continue
      if (exitingRef.current.has(item.id)) continue
      const el = itemRefs.current.get(item.id)
      if (!el) {
        purge(item.id)
        continue
      }
      exitingRef.current.add(item.id)
      playExit(el, 'rise', {
        onDone: () => {
          enteredRef.current.delete(item.id)
          exitingRef.current.delete(item.id)
          purge(item.id)
        },
      })
    }
  }, [toasts])

  return (
    <div className="snackbar-host">
      {toasts.map((item: ToastItem) => (
        <div
          key={item.id}
          ref={(el) => {
            if (el) itemRefs.current.set(item.id, el)
            else itemRefs.current.delete(item.id)
          }}
          className={`snackbar${item.dismissible ? ' dismissible' : ''}`}
          onClick={item.dismissible && !item.leaving ? () => dismiss(item.id) : undefined}
          role={item.dismissible ? 'button' : undefined}
        >
          {item.message}
        </div>
      ))}
    </div>
  )
}
