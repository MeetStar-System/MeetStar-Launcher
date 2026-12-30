import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { notifyStartupReady } from '../api/bridge'
import { isMainWindowVisible, onStartupMainShown } from '../api/windowApi'
import { useStartupExperience } from './useStartupExperience'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../api/bridge', () => ({ notifyStartupReady: vi.fn() }))
vi.mock('../api/windowApi', () => ({ isMainWindowVisible: vi.fn(), onStartupMainShown: vi.fn() }))

it('先订阅交接再通知宿主，主窗口显示后保持就绪', async () => {
  let handleShown = () => {}
  const unlisten = vi.fn()
  vi.mocked(onStartupMainShown).mockImplementation(async (handler) => {
    handleShown = handler
    return unlisten
  })
  vi.mocked(notifyStartupReady).mockResolvedValue(undefined)
  vi.mocked(isMainWindowVisible).mockResolvedValue(false)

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
