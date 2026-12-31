import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../../i18n/react'
import ToastHost from './ToastHost'
import { notify, purge } from './toast'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: true }))

it('仅保留最近三条，键盘关闭后焦点留在通知区，离开后继续计时', async () => {
  vi.useFakeTimers()
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  const ids = ['A', 'B', 'C', 'D'].map((message) => notify(message, { duration: 1000 }))
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <ToastHost />
        </LocaleProvider>,
      ),
    )
    expect(
      Array.from(document.body.querySelectorAll('[role="status"]'), (node) => node.textContent),
    ).toEqual(['D', 'C', 'B'])
    const close = () => document.body.querySelector<HTMLButtonElement>('.toast-close')!
    await act(async () => vi.advanceTimersByTimeAsync(400))
    await act(async () => close().focus())
    await act(async () => vi.advanceTimersByTimeAsync(2000))
    expect(document.body.querySelectorAll('.toast-card')).toHaveLength(3)
    await act(async () => close().click())
    expect(document.activeElement).toBe(close())
    await act(async () => close().blur())
    await act(async () => vi.advanceTimersByTimeAsync(590))
    expect(document.body.querySelectorAll('.toast-card')).toHaveLength(2)
    await act(async () => vi.advanceTimersByTimeAsync(20))
    expect(document.body.querySelector('.toast-card')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    ids.forEach(purge)
    el.remove()
    vi.useRealTimers()
  }
})

it('撤销只执行一次，操作失败时显示失败原因', async () => {
  const el = document.createElement('div')
  const root = createRoot(el)
  const undo = vi.fn().mockRejectedValue(new Error('保存后条目已更新'))
  const id = notify('已保存', { undo })
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <ToastHost />
        </LocaleProvider>,
      ),
    )
    await act(async () =>
      document.body.querySelector<HTMLButtonElement>('.toast-card .btn')!.click(),
    )
    expect(undo).toHaveBeenCalledOnce()
    expect(document.body.querySelector('[data-tone="error"] [role="status"]')?.textContent).toBe(
      '保存后条目已更新',
    )
    expect(document.body.querySelector('.toast-card .btn')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    purge(id)
  }
})

it('撤销完成时保留用户已移入输入框的焦点', async () => {
  const field = document.createElement('input')
  document.body.appendChild(field)
  const root = createRoot(document.createElement('div'))
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const id = notify('已保存', { undo: () => pending })
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <ToastHost />
        </LocaleProvider>,
      ),
    )
    const button = document.body.querySelector<HTMLButtonElement>('.toast-card .btn')!
    await act(async () => {
      button.focus()
      button.click()
    })
    await act(async () => field.focus())
    await act(async () => finish())
    expect(document.activeElement).toBe(field)
  } finally {
    await act(async () => root.unmount())
    field.remove()
    purge(id)
  }
})
