import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import Collections from './Collections'
import { invokeCommand } from '../../api/ipc'

vi.mock('../../api/ipc', () => ({ invokeCommand: vi.fn() }))
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../motion', () => ({ playButtonRipple: vi.fn(), useLoadingBar: vi.fn() }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

it.each([true, false])('先预览并确认安装，玩家选择预设后才应用，附带快照 %s', async (offline) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const apply = vi.fn()
  const info = { name: 'Demo', version: '1', id: 'demo', defaultPackId: 'p' }
  const bundle = {
    info,
    packs: [
      {
        name: 'Base',
        id: 'p',
        mods: ['steam:1'],
        locks: offline ? { 'steam:1': 'a'.repeat(64) } : null,
      },
    ],
  }
  const ipc = vi.mocked(invokeCommand).mockReset()
  ipc
    .mockResolvedValueOnce({ digest: 'before', rows: [] })
    .mockResolvedValueOnce(
      offline ? { ...bundle, offline: { token: 'preview', count: 1, bytes: 1024 } } : bundle,
    )
    .mockResolvedValueOnce({
      digest: 'after',
      rows: [{ id: '1', name: 'Demo · Base', mods: ['steam:1'], origin: { info, preset: 'p' } }],
    })
  const click = async (key: string) =>
    act(async () => {
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.textContent === key)!
        .click()
    })
  try {
    await act(async () =>
      root.render(
        <Collections
          game="hoi4"
          locked={false}
          perform={(fn) => fn()}
          apply={apply}
          edit={vi.fn()}
          installed={new Set()}
        />,
      ),
    )
    await click('collections.install')
    expect(ipc).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain(offline ? 'collections.included' : 'collections.missing')
    await click('collections.confirm')
    expect(ipc).toHaveBeenLastCalledWith('collections', {
      game: 'hoi4',
      request: {
        action: 'install',
        digest: 'before',
        bundle,
        ...(offline ? { token: 'preview' } : {}),
      },
    })
    expect(apply).not.toHaveBeenCalled()
    await click('collections.use')
    expect(apply).toHaveBeenCalledWith('Demo · Base')
  } finally {
    await act(async () => root.unmount())
  }
})
