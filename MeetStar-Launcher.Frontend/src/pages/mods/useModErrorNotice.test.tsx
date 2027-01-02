import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as toast from '../../components/ui/toast'
import { useModErrorNotice } from './useModErrorNotice'

vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
function Probe({ message }: { message: string | null }) {
  useModErrorNotice('game', message)
  return null
}
it('配置读写失败只通知一次，恢复后允许再次提醒', async () => {
  const notify = vi.spyOn(toast, 'notify').mockReturnValue(1)
  const root = createRoot(document.createElement('div'))
  const render = (message: string | null) =>
    act(async () =>
      root.render(
        <StrictMode>
          <Probe message={message} />
        </StrictMode>,
      ),
    )
  try {
    await render('MOD_IO')
    await render('MOD_IO')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(
      'MOD_IO',
      expect.objectContaining({ tone: 'error', dismissible: true }),
    )
    const open = vi.fn()
    window.addEventListener('msl-diagnostics', open, { once: true })
    notify.mock.calls[0][1]?.action?.run()
    expect(open.mock.calls[0][0].detail).toBe('game')
    await render(null)
    await render('MOD_IO')
    expect(notify).toHaveBeenCalledTimes(2)
  } finally {
    await act(async () => root.unmount())
    notify.mockRestore()
  }
})
