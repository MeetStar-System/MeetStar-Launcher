import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { gameOptions } from '../../api/gameOptions'
import { LocaleProvider } from '../../i18n/react'
import GameOptionsView from './GameOptionsView'
import type { PreferencesHandle } from './GamePreferencesView'

vi.mock('../../api/gameOptions', () => ({ gameOptions: vi.fn() }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))

it('只提交可编辑项，冲突时保留草稿并阻止未确认的退出', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const ref = createRef<PreferencesHandle>()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const mock = vi.mocked(gameOptions)
  mock
    .mockResolvedValueOnce({
      revision: 'r1',
      items: [
        { id: 'first', name: 'First', category: 'content', enabled: false, source: 'dlc' },
        { id: 'second', name: 'Second', category: 'custom_pack', enabled: true, source: 'dlc' },
        { id: 'fixed', name: 'Fixed', enabled: null, source: 'builtin_dlc' },
      ],
    })
    .mockRejectedValueOnce(new Error('conflict'))
  const render = async (running: boolean) =>
    act(async () =>
      root.render(
        <LocaleProvider>
          <GameOptionsView ref={ref} name="game" running={running} onBack={() => {}} />
        </LocaleProvider>,
      ),
    )
  try {
    await render(false)
    const switches = host.querySelectorAll<HTMLButtonElement>('[role="switch"]')
    expect(host.querySelectorAll('.dlc-group')).toHaveLength(3)
    expect(host.querySelectorAll('.dlc-group h2')[1].textContent).toContain('custom_pack')
    expect(switches.length).toBe(2)
    await act(async () => {
      switches[0].click()
      switches[1].click()
    })
    const apply = host.querySelector<HTMLButtonElement>('.btn-primary')!
    await act(async () => apply.click())
    expect(mock).toHaveBeenLastCalledWith('game', { revision: 'r1', enabled: ['first'] })
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(ref.current?.confirmLeave()).toBe(false)
    expect(switches[0].getAttribute('aria-checked')).toBe('true')
    await render(true)
    expect(switches[0].disabled).toBe(true)
    expect(apply.disabled).toBe(true)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    confirm.mockRestore()
    vi.unstubAllGlobals()
  }
})
