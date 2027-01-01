import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { gameOptions } from '../../api/gameOptions'
import { LocaleProvider } from '../../i18n/react'
import GameOptionsView from './GameOptionsView'
import type { PreferencesHandle } from './GamePreferencesView'

vi.mock('../../api/gameOptions', () => ({ gameOptions: vi.fn() }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))

it('DLC 即时保存，连续切换沿用已确认的修订，冲突只回退未保存项', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const ref = createRef<PreferencesHandle>()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const mock = vi.mocked(gameOptions)
  let finish!: () => void
  const firstWrite = new Promise<void>((resolve) => {
    finish = resolve
  })
  const initial = {
    revision: 'r1',
    items: [
      { id: 'first', name: 'First', category: 'content', enabled: false, source: 'dlc' },
      { id: 'second', name: 'Second', category: 'custom_pack', enabled: true, source: 'dlc' },
      { id: 'fixed', name: 'Fixed', enabled: null, source: 'builtin_dlc' },
    ],
  }
  mock
    .mockResolvedValueOnce(initial)
    .mockImplementationOnce(async () => {
      await firstWrite
      return {
        revision: 'r2',
        items: initial.items.map((item) =>
          item.id === 'first' ? { ...item, enabled: true } : item,
        ),
      }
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
    expect(host.querySelector('.btn-primary')).toBeNull()
    expect(mock).toHaveBeenLastCalledWith('game', { revision: 'r1', enabled: ['first', 'second'] })
    expect(ref.current?.confirmLeave()).toBe(false)
    expect(switches[1].getAttribute('aria-checked')).toBe('false')
    await act(async () => finish())
    expect(mock).toHaveBeenLastCalledWith('game', { revision: 'r2', enabled: ['first'] })
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(ref.current?.confirmLeave()).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(switches[1].getAttribute('aria-checked')).toBe('true')
    expect(switches[0].getAttribute('aria-checked')).toBe('true')
    await render(true)
    expect(switches[0].disabled).toBe(true)
    expect(host.querySelectorAll('[data-pending]')).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    confirm.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('都市天际线内置选项继续使用应用按钮', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const mock = vi.mocked(gameOptions).mockClear()
  const item = { id: 'builtin:money', name: 'Money', enabled: false, source: 'cities' }
  mock
    .mockResolvedValueOnce({ revision: '1', items: [item] })
    .mockResolvedValueOnce({ revision: '2', items: [{ ...item, enabled: true }] })

  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <GameOptionsView cities name="cities" onBack={() => {}} />
        </LocaleProvider>,
      ),
    )
    await act(async () => host.querySelector<HTMLButtonElement>('[role="switch"]')!.click())
    expect(mock).toHaveBeenCalledTimes(1)
    await act(async () => host.querySelector<HTMLButtonElement>('.btn-primary')!.click())
    expect(mock).toHaveBeenLastCalledWith('cities', { revision: '1', enabled: [item.id] })
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
