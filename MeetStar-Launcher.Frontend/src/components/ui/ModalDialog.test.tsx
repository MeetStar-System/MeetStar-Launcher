import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { LocaleProvider } from '../../i18n/react'
import ModalDialog from './ModalDialog'

it('关闭的弹窗不锁定页面，出场结束后释放滚动锁', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const render = (open: boolean) =>
    root.render(
      <LocaleProvider>
        <ModalDialog
          open={open}
          title="测试弹窗"
          onClose={() => {}}
          icon="logout"
          tone="danger"
          footer={
            <>
              <button data-dialog-cancel>取消</button>
              <button>退出</button>
            </>
          }
        >
          内容
        </ModalDialog>
      </LocaleProvider>,
    )

  try {
    await act(async () => render(false))
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false)

    await act(async () => render(true))
    expect(document.body.querySelector('.dialog[data-tone="danger"] .dialog-symbol')).not.toBeNull()
    expect(document.activeElement).toBe(document.body.querySelector('[data-dialog-cancel]'))
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(true)

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await act(async () => render(false))
    await act(async () => vi.advanceTimersByTime(150))
    expect(document.body.querySelector('.dialog')).toBeNull()
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(false)
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
    container.remove()
    vi.unstubAllGlobals()
  }
})
