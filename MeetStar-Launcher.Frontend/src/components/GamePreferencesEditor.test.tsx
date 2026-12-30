import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as api from '../api/gamePreferences'
import { IpcError } from '../api/ipc'
import { LocaleProvider } from '../i18n/react'
import GamePreferencesEditor, { type PreferencesHandle } from './GamePreferencesEditor'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('./ui/toast', () => ({ notify: vi.fn() }))
const snapshot: api.GamePreferences = {
  revision: 'original',
  overrides: {},
  fields: [
    {
      key: 'renderer',
      value: 'one',
      options: [
        ['one', 'One'],
        ['two', 'Two'],
      ],
      independentOptions: [['two', 'Two']],
    },
    { key: 'display_index', value: '0', options: [['0', 'Main']], independentOptions: [] },
  ],
}

it('独立设置只提交覆盖值，切回共用仅删除覆盖；未验证字段禁用', async () => {
  const request = vi
    .spyOn(api, 'gamePreferences')
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, overrides: { renderer: 'two' } })
    .mockResolvedValueOnce(snapshot)
  const host = document.createElement('div')
  const root = createRoot(host)
  const ref = createRef<PreferencesHandle>()
  const click = async (query: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(query)!.click())
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <GamePreferencesEditor ref={ref} name="test" />
        </LocaleProvider>,
      ),
    )
    const independent = host.querySelectorAll<HTMLButtonElement>('button[value="independent"]')
    expect(independent[1].disabled).toBe(true)
    await click('[value="independent"]')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    expect(ref.current?.confirmLeave()).toBe(false)
    await click('.btn-primary')
    expect(request).toHaveBeenLastCalledWith('test', {
      revision: 'original',
      values: {},
      expectedOverrides: {},
      overrideChanges: { renderer: 'two' },
    })
    expect(ref.current?.confirmLeave()).toBe(true)
    await click('[value="shared"]')
    await click('.btn-primary')
    expect(request).toHaveBeenLastCalledWith('test', {
      revision: 'original',
      values: {},
      expectedOverrides: { renderer: 'two' },
      overrideChanges: { renderer: null },
    })
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})

it('配置冲突保留草稿并阻止覆盖，切换游戏后丢弃旧请求的返回值', async () => {
  let resolveOld!: (value: api.GamePreferences) => void
  vi.spyOn(api, 'gamePreferences')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    .mockResolvedValueOnce(snapshot)
    .mockRejectedValueOnce(new IpcError('GAME_SETTINGS_CHANGED', 'changed'))
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = async (name: string) =>
    act(async () =>
      root.render(
        <LocaleProvider>
          <GamePreferencesEditor key={name} name={name} />
        </LocaleProvider>,
      ),
    )
  try {
    await render('old')
    await render('new')
    await act(async () => resolveOld({ ...snapshot, fields: [] }))
    await act(async () => host.querySelector<HTMLButtonElement>('[value="independent"]')!.click())
    await act(async () => host.querySelector<HTMLButtonElement>('.btn-primary')!.click())
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(host.querySelector('[value="independent"]')?.getAttribute('aria-checked')).toBe('true')
    expect(host.querySelector<HTMLButtonElement>('.btn-primary')!.disabled).toBe(true)
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})
