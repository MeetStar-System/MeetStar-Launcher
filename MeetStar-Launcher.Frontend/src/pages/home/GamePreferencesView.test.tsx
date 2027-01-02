import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as api from '../../api/gamePreferences'
import { IpcError } from '../../api/ipc'
import { currentLocale, translate } from '../../i18n'
import { LocaleProvider } from '../../i18n/react'
import GamePreferencesView, { type PreferencesHandle } from './GamePreferencesView'

vi.mock('./ModDirectories', () => ({ default: () => null }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
const snapshot: api.GamePreferences = {
  debugSupported: true,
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
    { key: 'refreshRate', value: '60', options: [], independentOptions: [] },
    { key: 'display_index', value: '0', options: [['0', 'Main']], independentOptions: [] },
  ],
}

function edit(host: HTMLElement, value: string) {
  const input = host.querySelector('input')!
  input.value = value
  input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
}

it('失焦自动提交，写入期间锁定切换，独立副本只读', async () => {
  let finish!: (result: api.GamePreferences) => void
  const request = vi
    .spyOn(api, 'gamePreferences')
    .mockResolvedValueOnce(snapshot)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValueOnce(snapshot)
  const host = document.createElement('div')
  const root = createRoot(host)
  const ref = createRef<PreferencesHandle>()
  const render = (shared: boolean) =>
    act(async () =>
      root.render(
        <LocaleProvider>
          <GamePreferencesView
            onBack={vi.fn()}
            key={String(shared)}
            name="test"
            instanceId="original-id"
            ref={ref}
            shared={shared}
          />
        </LocaleProvider>,
      ),
    )
  try {
    await render(true)
    expect(host.querySelector('.btn-primary')).toBeNull()
    await act(async () => edit(host, '120'))
    expect(request).toHaveBeenNthCalledWith(1, 'test', undefined, 'original-id')
    expect(request).toHaveBeenLastCalledWith(
      'test',
      {
        revision: 'original',
        values: { refreshRate: '120' },
        expectedOverrides: {},
      },
      'original-id',
    )
    expect(ref.current?.confirmLeave()).toBe(false)
    expect(host.querySelector('input')!.disabled).toBe(true)
    expect(host.querySelector<HTMLButtonElement>('.preferences-heading button')!.disabled).toBe(
      true,
    )
    await act(async () =>
      finish({ ...snapshot, revision: 'next', fields: [{ ...snapshot.fields[1], value: '120' }] }),
    )
    expect(ref.current?.confirmLeave()).toBe(true)
    expect(host.querySelector('input')!.value).toBe('120')
    await render(false)
    expect(host.querySelector('input')!.disabled).toBe(true)
    expect(host.querySelector('[value="independent"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})

it('外部修改后自动重读，切换游戏时忽略旧响应', async () => {
  let resolveOld!: (value: api.GamePreferences) => void
  const request = vi
    .spyOn(api, 'gamePreferences')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    .mockResolvedValueOnce(snapshot)
    .mockRejectedValueOnce(new IpcError('GAME_SETTINGS_CHANGED', 'changed'))
    .mockResolvedValueOnce({
      ...snapshot,
      revision: 'external',
      fields: [{ ...snapshot.fields[1], value: '90' }],
    })
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (name: string) =>
    act(async () =>
      root.render(
        <LocaleProvider>
          <GamePreferencesView onBack={vi.fn()} key={name} name={name} />
        </LocaleProvider>,
      ),
    )
  try {
    await render('old')
    await render('new')
    await act(async () => resolveOld({ ...snapshot, fields: [] }))
    await act(async () => edit(host, '120'))
    expect(request).toHaveBeenLastCalledWith('new', undefined, undefined)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(host.querySelector('input')!.value).toBe('90')
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})

it('重新读取时保留表单和布局，阻止重复请求，失败后允许重试', async () => {
  let finish!: (result: api.GamePreferences) => void
  const request = vi
    .spyOn(api, 'gamePreferences')
    .mockResolvedValueOnce(snapshot)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockRejectedValueOnce(new IpcError('GAME_SETTINGS_IO', 'read'))
    .mockResolvedValueOnce({
      ...snapshot,
      revision: 'next',
      fields: [{ ...snapshot.fields[1], value: '90' }],
    })
  const host = document.createElement('div')
  const root = createRoot(host)
  const refresh = () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          `.preferences-heading button[aria-label="${translate(currentLocale(), 'gamePreferences.reload')}"]`,
        )!
        .click(),
    )
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <GamePreferencesView name="test" onBack={vi.fn()} />
        </LocaleProvider>,
      ),
    )
    const input = host.querySelector('input')!
    await refresh()
    await refresh()
    expect(request).toHaveBeenCalledTimes(2)
    expect(host.querySelector('input')).toBe(input)
    expect(input.closest('[inert]')).not.toBeNull()
    expect(host.querySelectorAll('.preference-row')).toHaveLength(3)
    await act(async () => finish(snapshot))
    expect(host.querySelector('input')).toBe(input)
    expect(input.closest('[inert]')).toBeNull()
    await refresh()
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(host.querySelector('input')).toBe(input)
    await refresh()
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('input')!.value).toBe('90')
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})

it('调试模式显示当前跟随状态，单独覆盖不触发显示参数冲突', async () => {
  const request = vi
    .spyOn(api, 'gamePreferences')
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, overrides: { debugMode: 'off' } })
    .mockResolvedValueOnce({ ...snapshot, debugSupported: false })
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (name: string) =>
    act(async () =>
      root.render(
        <LocaleProvider>
          <GamePreferencesView key={name} name={name} debugOnly developerMode onBack={vi.fn()} />
        </LocaleProvider>,
      ),
    )
  try {
    await render('follow')
    expect(host.querySelector('.preference-row button')?.textContent).toContain(
      translate(currentLocale(), 'gamePreferences.followOn'),
    )
    await render('override')
    expect(host.querySelector('.preference-row button')?.textContent).toContain(
      translate(currentLocale(), 'gamePreferences.alwaysOff'),
    )
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await render('unsupported')
    expect(host.querySelector('.preference-row')?.querySelector('button')).toBeNull()
    expect(host.querySelector('.preference-row')?.textContent).toContain(
      translate(currentLocale(), 'gamePreferences.debugUnavailable'),
    )
  } finally {
    await act(async () => root.unmount())
    request.mockRestore()
  }
})
