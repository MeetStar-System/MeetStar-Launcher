import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { notifyStartupReady } from '../api/bridge'
import { readStartupStage, onStartupMainShown } from '../api/windowApi'
import { useStartupExperience } from './useStartupExperience'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../api/bridge', () => ({ notifyStartupReady: vi.fn() }))
vi.mock('../api/windowApi', () => ({ readStartupStage: vi.fn(), onStartupMainShown: vi.fn() }))

it('先订阅交接再通知宿主，主窗口显示后保持就绪', async () => {
  let handleShown = () => {}
  const unlisten = vi.fn()
  vi.mocked(onStartupMainShown).mockImplementation(async (handler) => {
    handleShown = handler
    return unlisten
  })
  vi.mocked(notifyStartupReady).mockResolvedValue(undefined)
  vi.mocked(readStartupStage).mockResolvedValue('waiting')

  function TestView() {
    return useStartupExperience(true, true) ? 'visible' : 'waiting'
  }

  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<TestView />))
    expect(onStartupMainShown).toHaveBeenCalledBefore(vi.mocked(notifyStartupReady))
    expect(container.textContent).toBe('waiting')

    await act(async () => handleShown())
    await act(async () => handleShown())
    expect(container.textContent).toBe('visible')
  } finally {
    await act(async () => root.unmount())
  }
  expect(unlisten).toHaveBeenCalledOnce()
})

it('首屏就绪即通知宿主，首屏等待期间保持加载页，丢失交接事件后读取就绪状态', async () => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.mocked(onStartupMainShown).mockResolvedValue(() => {})
  vi.mocked(readStartupStage).mockResolvedValueOnce('waiting').mockResolvedValueOnce('ready')
  function Page({ ready }: { ready: boolean }) {
    return useStartupExperience(ready, true) ? 'home' : 'loading'
  }
  const node = document.createElement('div')
  const root = createRoot(node)
  try {
    await act(async () => root.render(<Page ready={false} />))
    expect(notifyStartupReady).not.toHaveBeenCalled()
    await act(async () => root.render(<Page ready />))
    expect(notifyStartupReady).toHaveBeenCalledTimes(1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })
    expect(node.textContent).toBe('loading')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })
    expect(node.textContent).toBe('home')
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
  }
})
