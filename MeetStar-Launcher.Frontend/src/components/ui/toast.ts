import { useSyncExternalStore } from 'react'

/**
 * 轻量提示队列。
 * 只保留最近 3 条，避免连续失败时刷满屏幕。
 * 状态用模块级 store + useSyncExternalStore 订阅，notify 可在任何地方调用。
 * 出场动画需要条目在补间期间仍可见：dismiss 只置 leaving 标记，
 * 由 ToastHost 的动画回调调 purge 真正移除。
 */
export interface ToastItem {
  id: number
  message: string
  dismissible: boolean
  duration: number
  tone: 'success' | 'error' | 'warning' | 'info'
  action?: { label: string; run: () => void }
  undo?: () => Promise<void>
  /** 出场补间进行中：Host 据此播放离场并禁点 */
  leaving?: boolean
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

/** 订阅当前通知队列，按加入顺序返回。 */
export function useToasts(): ToastItem[] {
  return useSyncExternalStore(
    subscribe,
    () => toasts,
    () => toasts,
  )
}

/** 挂载后开始计时。撤销失败时回调抛出错误，界面保留失败提示。 */
export function notify(
  message: string,
  options: Partial<Pick<ToastItem, 'duration' | 'dismissible' | 'tone' | 'undo' | 'action'>> = {},
): number {
  const id = (seq += 1)
  const item: ToastItem = {
    id,
    message,
    dismissible: options.dismissible ?? false,
    duration: options.duration ?? (options.dismissible ? 6000 : 4500),
    tone: options.tone ?? (options.dismissible ? 'error' : 'success'),
    action: options.action,
    undo: options.undo,
  }

  toasts = [...toasts, item].slice(-3)
  emit()

  return id
}

/** 出场结束后的真正移除：只由 ToastHost 的动画回调调用 */
export function purge(id: number) {
  const next = toasts.filter((item) => item.id !== id)
  if (next.length !== toasts.length) {
    toasts = next
    emit()
  }
}

/** 置 leaving 标记：条目仍在 DOM，Host 播完出场再 purge */
export function dismiss(id: number) {
  const current = toasts.find((item) => item.id === id)
  if (!current || current.leaving) return
  toasts = toasts.map((item) => (item.id === id ? { ...item, leaving: true } : item))
  emit()
}
