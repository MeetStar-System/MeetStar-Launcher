import { useSyncExternalStore } from 'react'

/**
 * 轻量提示队列（React 版）：替代组件库的 snackbar。
 * 只保留最近 3 条，避免连续失败时刷满屏幕。
 * 状态用模块级 store + useSyncExternalStore 订阅，notify 可在任何地方调用。
 */
export interface ToastItem {
  id: number
  message: string
  dismissible: boolean
}

let toasts: ToastItem[] = []
let seq = 0

const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    subscribe,
    () => toasts,
    () => toasts,
  )
}

export function notify(
  message: string,
  options: { duration?: number; dismissible?: boolean } = {},
): number {
  const id = (seq += 1)
  const item: ToastItem = {
    id,
    message,
    dismissible: options.dismissible ?? false,
  }

  toasts = [...toasts, item].slice(-3)
  emit()

  window.setTimeout(() => dismiss(id), options.duration ?? (item.dismissible ? 6000 : 2600))
  return id
}

export function dismiss(id: number) {
  const next = toasts.filter((item) => item.id !== id)
  if (next.length !== toasts.length) {
    toasts = next
    emit()
  }
}
