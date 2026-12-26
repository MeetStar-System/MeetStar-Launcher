import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { installMockHost } from '../../api/mock'
import { loadMods, saveModpack } from '../../api/mods'
import ModsView from './ModsView'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../../motion', () => ({
  useChangeTween: () => ({ current: null }),
  useForceMountPresence: (open: boolean) => [!open, null],
  useEnter: () => null,
  useSkeletonPulse: () => ({ current: null }),
}))
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/ui/Icon', () => ({ default: () => null }))

it('首次拉取期间显示骨架占位，数据到位后切换为真实内容', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    // 首次调用保持 pending 铺骨架，放行真实数据后断言切换到内容
    const modsApi = await import('../../api/mods')
    const originalLoadMods = modsApi.loadMods
    let resolveFirst: (value: Awaited<ReturnType<typeof modsApi.loadMods>>) => void = () => {}
    let calls = 0
    const loadSpy = vi.spyOn(modsApi, 'loadMods').mockImplementation(() => {
      calls += 1
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      return originalLoadMods('Hearts of Iron IV')
    })
    await act(async () =>
      root.render(
        <ModsView
          game="Hearts of Iron IV"
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          errorMessage={String}
        />,
      ),
    )
    expect(host.querySelector('.mods-skeleton')).not.toBeNull()
    expect(host.querySelector('.mods-skeleton')!.getAttribute('aria-busy')).toBe('true')
    await act(async () => {
      const state = await originalLoadMods('Hearts of Iron IV')
      resolveFirst({ ...state, mods: [{ ...state.mods[0], name: '[测试] 模组' }] })
    })
    expect(host.querySelector('.mods-skeleton')).toBeNull()
    expect(host.querySelector('.mods-sources')).not.toBeNull()
    expect(host.querySelector('.mods-installed .mods-icon')?.textContent).toBe('测')
    loadSpy.mockRestore()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('Steam lookup adds a reference and keeps launch disabled until the mod is installed', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ModsView
          game="Hearts of Iron IV"
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          errorMessage={String}
        />,
      ),
    )
    const panel = host.querySelector<HTMLElement>('#mods-sources')!
    expect(panel.hidden).toBe(true)
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-controls="mods-sources"]')!.click(),
    )
    expect(panel.hidden).toBe(false)
    const select = host.querySelector<HTMLSelectElement>('.mods-sources select')!
    await act(async () => {
      select.value = 'steam'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const input = host.querySelector<HTMLInputElement>('.mods-source-input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        '987654321',
      )
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const button = (label: string) =>
      [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!
    await act(async () => button('mods.lookup').click())
    expect(host.textContent).toContain('Workshop example')
    await act(async () => button('mods.addReference').click())
    expect(host.textContent).toContain('steam:987654321')
    expect(host.textContent).toContain('mods.missingCount')
    expect(button('mods.launch').disabled).toBe(true)
    const missing = host.querySelector<HTMLButtonElement>(
      '.mods-installed li:has(.mods-missing) [aria-checked="true"]',
    )!
    await act(async () => missing.click())
    expect(host.textContent).not.toContain('mods.missingCount')
    expect(button('mods.launch').disabled).toBe(false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('整合包界面能启用模组、调整顺序、保存及启动', async () => {
  installMockHost()
  const game = 'Hearts of Iron IV'
  const initial = await loadMods(game)
  const pack = initial.packs[0]
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const onLaunch = vi.fn()
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)!
  try {
    await act(async () => {
      root.render(
        <ModsView
          game={game}
          launching={false}
          onBack={() => {}}
          onLaunch={onLaunch}
          errorMessage={String}
        />,
      )
    })
    expect(host.querySelector('.mods-pack')?.textContent).toBe(pack.name)
    expect(host.querySelector('.mods-heading input')).toBeNull()
    await act(async () => {
      host
        .querySelector('[aria-label="mods.moreActions"]')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    const analyze = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === 'mods.analyze',
    )!
    await act(async () => analyze.click())
    expect(host.textContent).toContain('mods.analysisCounts')
    const enable = host.querySelector<HTMLButtonElement>(
      '.mods-installed [role="switch"][aria-checked="false"]',
    )!
    expect(enable.getAttribute('aria-checked')).toBe('false')
    const search = host.querySelector<HTMLInputElement>('.mods-search')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        initial.mods[1].id,
      )
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelectorAll('.mods-installed li')).toHaveLength(1)
    await act(async () => enable.click())
    expect(host.querySelector('.mods-installed [role="switch"]')).toBe(enable)
    await act(async () => host.querySelector<HTMLButtonElement>('.mods-search-clear')!.click())
    expect(
      host.querySelectorAll('.mods-installed [role="switch"][aria-checked="true"]'),
    ).toHaveLength(2)
    expect(host.querySelectorAll('.mods-installed [role="switch"]')[1]).toBe(enable)
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.mods-tab')[1].click())
    expect(host.querySelectorAll('.mods-enabled li')).toHaveLength(2)
    expect(host.querySelectorAll('.mods-enabled .mods-icon')).toHaveLength(2)
    expect(host.textContent).toContain('mods.analysisStale')
    expect(button('mods.launch').disabled).toBe(true)
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('button[aria-label="mods.up"]:not([disabled])')!
        .click(),
    )
    await act(async () => button('common.save').click())
    const stored = (await loadMods(game)).packs.find((item) => item.name === pack.name)!
    expect(stored.modIds).toEqual([initial.mods[1].id, initial.mods[0].id])
    expect(button('mods.launch').disabled).toBe(false)
    await act(async () => button('mods.launch').click())
    expect(onLaunch).toHaveBeenCalledWith(pack.name)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    await saveModpack(game, pack, pack.name)
  }
})
