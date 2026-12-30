import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as bus from '../../../api/bus'
import * as logs from '../../../api/logs'
import { LocaleProvider } from '../../../i18n/react'
import LogView from './LogView'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

it('默认追踪日志末尾，关闭后新行照常追加并保留滚动位置', async () => {
  const readLog = vi.spyOn(logs, 'readLog').mockResolvedValue({
    name: 'host.log',
    content: '启动日志',
    truncated: false,
  })
  const onLogWritten = vi.spyOn(bus, 'onLogWritten').mockResolvedValue(() => {})
  const scrollHeight = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(300)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(
        <LocaleProvider>
          <LogView />
        </LocaleProvider>,
      )
    })
    const output = container.querySelector<HTMLElement>('[role="log"]')!
    const follow = container.querySelector<HTMLButtonElement>('[role="switch"]')!
    const writeLog = onLogWritten.mock.calls[0][0]
    expect(follow.getAttribute('aria-checked')).toBe('true')
    expect(output.scrollTop).toBe(300)

    scrollHeight.mockReturnValue(400)
    await act(async () => writeLog({ level: 'INFO', tag: 'test', message: '追踪中的新行' }))
    expect(output.scrollTop).toBe(400)

    await act(async () => follow.click())
    expect(follow.getAttribute('aria-checked')).toBe('false')
    output.scrollTop = 20
    scrollHeight.mockReturnValue(500)
    await act(async () => writeLog({ level: 'INFO', tag: 'test', message: '关闭追踪后的新行' }))
    expect(output.textContent).toContain('关闭追踪后的新行')
    expect(output.scrollTop).toBe(20)

    await act(async () => follow.click())
    expect(output.scrollTop).toBe(500)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    scrollHeight.mockRestore()
    onLogWritten.mockRestore()
    readLog.mockRestore()
  }
})
