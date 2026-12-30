import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as bus from '../../../api/bus'
import * as logs from '../../../api/logs'
import { LocaleProvider } from '../../../i18n/react'
import LogManagement from './LogManagement'
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
it('普通模式仅管理历史归档，实时订阅随开发者模式关闭', async () => {
  const data: logs.LogInventory = {
    today: '2026-12-29',
    failed: false,
    files: [
      { id: 'current', name: 'host.log', kind: 'current', day: '2026-12-29', size: 12 },
      { id: 'old', name: 'host-2026-12-10.zip', kind: 'archive', day: '2026-12-10', size: 80 },
    ],
  }
  vi.spyOn(logs, 'logInventory').mockResolvedValue(data)
  const remove = vi.spyOn(logs, 'deleteLogs').mockResolvedValue()
  vi.spyOn(logs, 'readLog').mockResolvedValue({ name: 'host.log', content: '', truncated: false })
  const off = vi.fn()
  const listen = vi.spyOn(bus, 'onLogWritten').mockResolvedValue(off)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const days = vi.fn()
  const render = async (dev: boolean) => {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <LogManagement desktop developerMode={dev} days={30} onDays={days} />
        </LocaleProvider>,
      ),
    )
  }
  const click = async (selector: string) => {
    await act(async () => container.querySelector<HTMLElement>(selector)!.click())
  }
  try {
    await render(false)
    expect(container.querySelector('[role="radiogroup"]')).toBeNull()
    expect(container.querySelector<HTMLInputElement>('input')!.disabled).toBe(true)
    const trigger = container.querySelector<HTMLButtonElement>('.log-keep button')!
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })
    const choices = document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
    expect(choices).toHaveLength(5)
    expect(choices[2].getAttribute('aria-checked')).toBe('true')
    await act(async () => choices[0].click())
    expect(days).not.toHaveBeenCalled()
    await click('.log-confirm button:last-child')
    expect(days).toHaveBeenCalledWith(7)
    await click('.log-file:last-child input')
    await click('.log-total ~ button:last-child')
    expect(remove).not.toHaveBeenCalled()
    await click('.log-confirm button:last-child')
    expect(remove).toHaveBeenCalledWith(['old'])
    await render(true)
    expect(listen).not.toHaveBeenCalled()
    await click('[role="radio"][value="live"]')
    expect(listen).toHaveBeenCalledOnce()
    await render(false)
    expect(off).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.restoreAllMocks()
  }
})
