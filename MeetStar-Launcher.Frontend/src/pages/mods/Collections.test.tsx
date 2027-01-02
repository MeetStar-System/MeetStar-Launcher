import type { ReactNode } from 'react'
vi.mock('../../components/ui/ModalDialog', () => ({
  default: ({
    open,
    title,
    children,
    footer,
    onClose,
  }: {
    open: boolean
    title: string
    children: ReactNode
    footer?: ReactNode
    onClose: () => void
  }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        {children}
        {footer}
        <button onClick={onClose}>close</button>
      </div>
    ) : null,
}))
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import Collections from './Collections'
import { matchesVersion, validVersion } from './CollectionRequirements'
import { invokeCommand } from '../../api/ipc'

vi.mock('../../api/ipc', () => ({ invokeCommand: vi.fn() }))
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))
vi.mock('../../motion', () => ({
  revealEmpty: vi.fn(),
  useLayoutMotion: () => ({ current: null }),
  playButtonRipple: vi.fn(),
  useLoadingBar: vi.fn(),
}))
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

it('区分完整版本、分支和无法读取的游戏版本', () => {
  expect(matchesVersion('1.37.*', 'v1.37.5.0')).toBe(true)
  expect(matchesVersion('1.37.*', 'v1.370.5')).toBe(false)
  expect(matchesVersion('1.37', 'v1.37.5')).toBe(false)
  expect(matchesVersion('1.37', 'v1.37')).toBe(true)
  expect(matchesVersion('1.37', null)).toBeNull()
  expect(validVersion('1.37.*')).toBe(true)
  expect(validVersion('1.*.0')).toBe(false)
})

it('详情展示封面、版本和各项 DLC 状态，返回列表保留预设', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const info = {
    id: 'test',
    name: 'Test',
    version: '1',
    gameVersion: '1.37.*',
    coverHash: 'sha',
    requiredDlc: ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id })),
  }
  const ipc = vi.mocked(invokeCommand).mockReset()
  ipc
    .mockResolvedValueOnce({
      digest: 'current',
      rows: [
        {
          id: '1',
          name: 'Standard',
          mods: ['steam:1'],
          origin: { info, preset: 'p', settings: { debug: true, dlc: { a: false } } },
        },
      ],
      covers: { sha: 'YWJj' },
    })
    .mockResolvedValueOnce({ version: 'v1.37.5.0', gameId: 'eu4', debug: true })
    .mockResolvedValueOnce({
      items: [
        { id: 'a', enabled: true },
        { id: 'b', enabled: false },
        { id: 'c', enabled: null },
      ],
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
          game="eu4"
          locked={false}
          perform={(fn) => fn()}
          apply={vi.fn()}
          edit={vi.fn()}
          installed={new Set()}
        />,
      ),
    )
    await click('collections.details')
    const requests = ipc.mock.calls.length
    await click('collections.remove')
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('collections.removeHint')
    await click('common.cancel')
    expect(host.querySelector('[role=dialog]')).toBeNull()
    expect(ipc).toHaveBeenCalledTimes(requests)
    expect(host.querySelector('img')?.src).toBe('data:image/jpeg;base64,YWJj')
    for (const key of ['match', 'enabled', 'disabled', 'integrated', 'absent'])
      expect(host.textContent).toContain('collections.' + key)
    expect(host.textContent).not.toContain('steam:1')
    await click('collections.contents')
    expect(host.querySelector('[role=dialog]')?.textContent).toContain('steam:1')
    await click('close')
    expect(host.querySelector('.collection-settings')).toBeNull()
    await click('collections.localSettings')
    expect(ipc).toHaveBeenLastCalledWith('game_options', { game: 'eu4', change: null })
    expect(host.querySelectorAll('.collection-settings .ui-select')).toHaveLength(3)
    await click('collections.resetSettings')
    ipc.mockResolvedValueOnce({
      digest: 'changed',
      rows: [{ id: '1', name: 'Standard', mods: ['steam:1'], origin: { info, preset: 'p' } }],
    })
    await click('collections.saveSettings')
    expect(ipc).toHaveBeenLastCalledWith('collections', {
      game: 'eu4',
      request: {
        action: 'settings',
        id: 'test',
        digest: 'current',
        settings: { debug: null, dlc: {} },
      },
    })
    await click('collections.back')
    expect(host.textContent).toContain('Standard')
    expect(host.textContent).not.toContain('collections.contents')
  } finally {
    await act(async () => root.unmount())
  }
})

it.each(['history', 'check'])('预览版本后确认才安装 %s', async (action) => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const info = { id: 'demo', name: 'Demo', version: '2', defaultPackId: 'base' }
  const versions = {
    source: 'https://example.org/releases.json',
    history: [{ hash: 'saved', time: 1000, version: '1' }],
  }
  const row = {
    id: '1',
    name: 'Base',
    mods: ['steam:1'],
    origin: { info, preset: 'base', versions },
  }
  const catalog = { digest: 'original', rows: [row] }
  const bundle = {
    info: { ...info, version: action === 'history' ? '1' : '3' },
    packs: [{ id: 'base', name: 'Base', mods: ['steam:2'] }],
  }
  const ipc = vi.mocked(invokeCommand).mockReset()
  ipc
    .mockResolvedValueOnce(catalog)
    .mockResolvedValueOnce({ gameId: 'hoi4', version: 'v1' })
    .mockResolvedValueOnce({ items: [] })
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
          apply={vi.fn()}
          edit={vi.fn()}
          installed={new Set()}
        />,
      ),
    )
    await click('collections.details')
    expect(host.textContent).not.toContain('collections.history')
    await click('collections.versions')
    expect(ipc).toHaveBeenCalledTimes(3)
    if (action === 'check') {
      ipc.mockResolvedValueOnce({
        releases: [
          { version: '3', size: 1024, sha256: 'verified', newer: true, notes: 'test notes' },
        ],
      })
      await click('collections.check')
      expect(host.textContent).toContain('test notes')
    }
    ipc.mockResolvedValueOnce(bundle)
    await click(action === 'check' ? 'collections.download' : 'collections.restorePreview')
    expect(ipc).toHaveBeenLastCalledWith('collections', {
      game: 'hoi4',
      request: {
        action,
        digest: 'original',
        id: 'demo',
        ...(action === 'check' ? { download: 'verified' } : { hash: 'saved' }),
      },
    })
    await click('collections.contents')
    expect(host.textContent).toContain('steam:2')
    await click('close')
    ipc.mockResolvedValueOnce(catalog)
    await click(action === 'check' ? 'collections.updateConfirm' : 'collections.restoreConfirm')
    expect(ipc).toHaveBeenLastCalledWith('collections', {
      game: 'hoi4',
      request: { action: 'install', digest: 'original', bundle },
    })
  } finally {
    await act(async () => root.unmount())
  }
})
