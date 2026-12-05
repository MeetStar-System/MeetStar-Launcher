import { reactive } from 'vue'

/**
 * 轻量提示队列：替代组件库的 snackbar。
 * 只保留最近 3 条，避免连续失败时刷满屏幕。
 */
export interface ToastItem {
  id: number
  message: string
  dismissible: boolean
}

export const toasts = reactive<ToastItem[]>([])

let seq = 0

export function notify(
  message: string,
  options: { duration?: number; dismissible?: boolean } = {},
) {
  const id = (seq += 1)
  const item: ToastItem = {
    id,
    message,
    dismissible: options.dismissible ?? false,
  }

  toasts.push(item)
  while (toasts.length > 3) toasts.shift()

  window.setTimeout(() => dismiss(id), options.duration ?? (item.dismissible ? 6000 : 2600))
  return id
}

export function dismiss(id: number) {
  const index = toasts.findIndex((item) => item.id === id)
  if (index >= 0) toasts.splice(index, 1)
}
