import { useToasts, dismiss } from './toast'

/** 提示条宿主：渲染当前队列；条目点击可关闭（dismissible 时）。样式沿用 ui.css 的 .toast 系列 */
export default function ToastHost() {
  const toasts = useToasts()
  if (!toasts.length) return null

  return (
    <div className="toast-host">
      {toasts.map((item) => (
        <div
          key={item.id}
          className={`toast${item.dismissible ? ' dismissible' : ''}`}
          onClick={item.dismissible ? () => dismiss(item.id) : undefined}
          role={item.dismissible ? 'button' : undefined}
        >
          {item.message}
        </div>
      ))}
    </div>
  )
}
