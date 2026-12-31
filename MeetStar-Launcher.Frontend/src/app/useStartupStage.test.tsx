import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { beginStartup, onStartupStage, readStartupStage, type StartupStage } from '../api/windowApi'
import { useStartupStage } from './useStartupStage'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../api/ipc', () => ({ hasHost: () => true }))
vi.mock('../api/windowApi', () => ({
  beginStartup: vi.fn(),
  readStartupStage: vi.fn(),
  onStartupStage: vi.fn(),
}))

function Stage({ enabled = true }: { enabled?: boolean }) {
  return useStartupStage(enabled)
}

it('启动事件先于快照时不回退，漏掉服务就绪事件后补读并取消订阅', async () => {
  vi.useFakeTimers()
  const off = vi.fn()
  let emit: (value: StartupStage) => void = () => {}
  vi.mocked(onStartupStage).mockImplementation(async (handler) => {
    emit = handler
    return off
  })
  vi.mocked(beginStartup).mockImplementation(async () => {
    emit('plugins')
    return 'library'
  })
  vi.mocked(readStartupStage).mockResolvedValue('interface')
  const node = document.createElement('div')
  const root = createRoot(node)
  try {
    await act(async () => root.render(<Stage enabled={false} />))
    expect(beginStartup).not.toHaveBeenCalled()
    expect(onStartupStage).not.toHaveBeenCalled()
    expect(readStartupStage).not.toHaveBeenCalled()
    await act(async () => root.render(<Stage />))
    expect(onStartupStage).toHaveBeenCalledBefore(vi.mocked(beginStartup))
    expect(node.textContent).toBe('plugins')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })
    expect(node.textContent).toBe('interface')
    expect(off).toHaveBeenCalledOnce()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(readStartupStage).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
  }
})
