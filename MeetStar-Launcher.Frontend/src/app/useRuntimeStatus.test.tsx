import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as api from '../api/runtime'
import * as toast from '../components/ui/toast'
import { LocaleProvider } from '../i18n/react'
import { useRuntimeStatus } from './useRuntimeStatus'

function Probe({ blocked }: { blocked: boolean }) {
  return useRuntimeStatus(true, blocked).running.join(',')
}

it('事件先于快照到达时保留新版本，延迟展示、去重并撤销提醒', async () => {
  const offline: api.RuntimeSnapshot = {
    revision: 2,
    steam: 'stopped',
    runningApps: ['game'],
    notice: { id: 2, kind: 'offline', tone: 'warning' },
  }
  const online: api.RuntimeSnapshot = {
    revision: 1,
    steam: 'running',
    runningApps: [],
    notice: null,
  }
  let push!: (value: api.RuntimeSnapshot) => void
  const off = vi.fn()
  vi.spyOn(api, 'onRuntimeChanged').mockImplementation(async (handler) => {
    push = handler
    push(offline)
    return off
  })
  const read = vi.spyOn(api, 'runtimeSnapshot').mockResolvedValue(online)
  const notify = vi.spyOn(toast, 'notify').mockReturnValue(42)
  const dismiss = vi.spyOn(toast, 'dismiss').mockImplementation(() => {})
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (blocked: boolean) =>
    act(async () =>
      root.render(
        <LocaleProvider>
          <Probe blocked={blocked} />
        </LocaleProvider>,
      ),
    )
  try {
    await render(true)
    expect(host.textContent).toBe('game')
    expect(notify).not.toHaveBeenCalled()
    await render(false)
    await act(async () => {
      push({ ...offline, revision: 3, runningApps: [] })
      push(offline)
    })
    expect(host.textContent).toBe('')
    expect(notify).toHaveBeenCalledTimes(1)
    await act(async () => push({ ...online, revision: 4 }))
    expect(dismiss).toHaveBeenCalledWith(42)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      push({ ...offline, revision: 5, notice: { ...offline.notice!, id: 5 } })
    })
    read.mockResolvedValue({ ...online, revision: 6 })
    hidden.mockReturnValue(false)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(notify).toHaveBeenCalledTimes(1)
    await act(async () => push({ ...offline, revision: 7, notice: { ...offline.notice!, id: 7 } }))
    expect(notify).toHaveBeenCalledTimes(2)
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
  expect(off).toHaveBeenCalledOnce()
})

it('订阅失败后退避重连，读取失败时复用订阅，卸载取消重试', async () => {
  vi.useFakeTimers()
  const off = vi.fn()
  const listen = vi
    .spyOn(api, 'onRuntimeChanged')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(off)
  const read = vi.spyOn(api, 'runtimeSnapshot').mockRejectedValue(new Error('offline'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const root = createRoot(document.createElement('div'))
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <Probe blocked={false} />
        </LocaleProvider>,
      ),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(listen).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenCalledTimes(2)
    await act(async () => root.unmount())
    await vi.advanceTimersByTimeAsync(10000)
    expect(off).toHaveBeenCalledOnce()
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})
