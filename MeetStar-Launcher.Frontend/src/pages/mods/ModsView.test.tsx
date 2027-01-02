import * as files from '../../api/modFiles'
import { useInstallQueue } from './installQueue'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { installMockHost } from '../../api/mock'
import { loadMods, saveModpack } from '../../api/mods'
import SteamWorkshop from './SteamWorkshop'
import ModsView from './ModsView'
import ActiveModsView from './ActiveModsView'
import ModIcon from '../../components/ModIcon'
import * as api from '../../api/mods'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../../motion', () => ({
  prefersReducedMotion: () => true,
  showFloatingLayer: () => undefined,
  playButtonRipple: vi.fn(),
  revealEmpty: () => undefined,
  playEnter: () => ({ kill: () => {} }),
  playExit: (_el: HTMLElement, _variant: string, options: { onDone: () => void }) => {
    options.onDone()
    return { kill: () => {} }
  },
  playStaggerEnter: () => [],
  playWorkshopRows: () => () => {},
  transitionModsTab: (_panel: HTMLElement, _change: string, update: () => void) => update(),
  transitionWorkshop: (_row: HTMLElement, update: () => void) => update(),
  transitionDetail: (_row: HTMLElement, update: () => void) => update(),
  useCountUp: () => ({ current: null }),
  useLayoutMotion: () => ({ current: null }),
  useGameTabMotion: () => ({ current: null }),
  useLabelWidth: () => ({ current: null }),
  useChangeTween: () => ({ current: null }),
  useForceMountPresence: (open: boolean) => [!open, () => {}],
  playDeleteMark: () => Promise.resolve(),
  playDialogAction: () => Promise.resolve(),
  useEnter: () => ({ current: null }),
  useLoadingBar: () => ({ current: null }),
  useSkeletonPulse: () => ({ current: null }),
}))
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/ui/Icon', () => ({ default: () => null }))

async function chooseSteam(host: HTMLElement) {
  const trigger = host.querySelector<HTMLButtonElement>('.ui-select')!
  await act(async () => {
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
  })
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
    (row) => row.textContent === 'mods.source.steam',
  )
  expect(item).toBeDefined()
  await act(async () => item!.click())
}

/** 打开添加模组对话框并返回其面板，输入与按钮都在面板内查找。 */
async function openAddMods(host: HTMLElement, label = 'mods.addMods') {
  const trigger = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label,
  )!
  await act(async () => trigger.click())
  return document.querySelector<HTMLElement>('.dialog')!
}

function dialogInput(panel: HTMLElement, label: string) {
  return panel.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
}

function dialogButton(panel: HTMLElement, label: string) {
  return [...panel.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
  )!
}

async function enterValue(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('重扫时保留同路径图标，跳过过期结果，换路径后清除旧图', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const images: HTMLImageElement[] = []
  const originalImage = window.Image
  const revoke = vi.fn()
  const load = vi.spyOn(api, 'loadModIcon').mockImplementation(async () => 'blob:' + images.length)
  vi.stubGlobal('Image', function () {
    const image = new originalImage()
    images.push(image)
    return image
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.notify([{ isIntersecting: true }])
      }
      disconnect() {}
    },
  )
  const originalRevoke = URL.revokeObjectURL
  URL.revokeObjectURL = revoke
  const scan = (iconPath = 'cover.png') =>
    act(async () => {
      root.render(
        <ModIcon
          name="测试"
          mod={{
            id: 'local:test',
            name: '测试',
            source: 'local',
            version: null,
            supportedVersion: null,
            isAvailable: true,
            iconPath,
          }}
        />,
      )
    })
  try {
    await scan()
    images[0].dispatchEvent(new Event('load'))
    await scan()
    expect(host.querySelector('img')).toBe(images[0])
    await scan()
    images[1].dispatchEvent(new Event('load'))
    expect(host.querySelector('img')).toBe(images[0])
    images[2].dispatchEvent(new Event('load'))
    expect([...host.querySelectorAll('img')]).toEqual([images[2]])
    await scan('other.png')
    expect(host.querySelector('img')).toBeNull()
    expect(revoke).toHaveBeenCalledTimes(3)
  } finally {
    await act(async () => root.unmount())
    load.mockRestore()
    URL.revokeObjectURL = originalRevoke
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  }
})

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
          deepAnalysis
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
    expect(host.querySelector('.mods-editor-toolbar')).not.toBeNull()
    expect(host.querySelector('.mods-enabled .mods-icon')?.textContent).toBe('测')
    loadSpy.mockRestore()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('通过 Steam 官方链接定位本地已有的条目，点击订阅后保留游戏与整合包选择', async () => {
  installMockHost()
  const game = 'Hearts of Iron IV'
  const rootElement = document.createElement('div')
  const root = createRoot(rootElement)
  const lookup = vi.spyOn(api, 'lookupWorkshop')
  const subscribe = vi.spyOn(api, 'subscribeMod').mockResolvedValue(['1001'])
  const before = await api.readActiveMods(game)
  try {
    await act(async () =>
      root.render(
        <ModsView
          game={game}
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          errorMessage={String}
        />,
      ),
    )
    const panel = await openAddMods(rootElement)
    const input = dialogInput(panel, 'mods.workshopInput')
    for (const invalid of [
      '0',
      '18446744073709551616',
      'https://example.org/sharedfiles/filedetails/?id=1001',
      'https://steamcommunity.com/sharedfiles/filedetails/?id=1&id=2',
      'https://steamcommunity.com/app/394360/?id=1001',
    ]) {
      await enterValue(input, invalid)
      expect(dialogButton(panel, 'mods.lookup').disabled).toBe(true)
    }
    await enterValue(
      input,
      'https://steamcommunity.com/sharedfiles/filedetails/?id=1001&l=schinese',
    )
    await act(async () => dialogButton(panel, 'mods.lookup').click())
    expect(lookup).toHaveBeenCalledWith(game, '1001')
    expect(subscribe).not.toHaveBeenCalled()
    await act(async () => dialogButton(panel, 'mods.subscribe').click())
    expect(subscribe).toHaveBeenCalledExactlyOnceWith(game, '1001')
    expect(dialogButton(panel, 'mods.subscribed').disabled).toBe(true)
    expect(await api.readActiveMods(game)).toEqual(before)
  } finally {
    await act(async () => root.unmount())
    lookup.mockRestore()
    subscribe.mockRestore()
  }
})

it('Steam 下载完成后编辑器自动更新目录并保留未保存的引用', async () => {
  const watch = vi.spyOn(files, 'watchModFiles')
  const catalog = vi.spyOn(api, 'loadMods')
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ModsView
          deepAnalysis
          game="Hearts of Iron IV"
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          errorMessage={String}
        />,
      ),
    )
    expect(host.querySelector('.dialog')).toBeNull()
    const panel = await openAddMods(host)
    await enterValue(dialogInput(panel, 'mods.workshopInput'), '987654321')
    const button = (label: string) =>
      [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)!
    await act(async () => dialogButton(panel, 'mods.lookup').click())
    expect(panel.textContent).toContain('Workshop example')
    await act(async () => dialogButton(panel, 'mods.addReference').click())
    await act(async () => panel.querySelector<HTMLButtonElement>('.dialog-head .icon-btn')!.click())
    expect(host.textContent).toContain('steam:987654321')
    expect(host.textContent).toContain('mods.missingCount')
    expect(button('mods.launch').disabled).toBe(true)
    const state = await loadMods('Hearts of Iron IV')
    const mod = { ...state.mods[0], id: 'steam:987654321', name: 'Installed Workshop item' }
    catalog.mockResolvedValueOnce({ ...state, mods: [...state.mods, mod] })
    await act(async () => {
      watch.mock.calls.at(-1)![1]({ game: 'Hearts of Iron IV', catalog: true, active: true })
    })
    expect(host.textContent).toContain('Installed Workshop item')
    expect(host.textContent).not.toContain('mods.missingCount')
    expect(host.querySelectorAll('.mods-enabled li')).toHaveLength(2)
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    const missing = host.querySelector<HTMLButtonElement>(
      '.mods-enabled li:has(.mods-missing) [aria-label="mods.removeFromPack"]',
    )!
    await act(async () => missing.click())
    expect(host.textContent).not.toContain('mods.missingCount')
    expect(button('mods.launch').disabled).toBe(false)
  } finally {
    catalog.mockRestore()
    watch.mockRestore()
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
          deepAnalysis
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
    const menuAction = async (label: string, selector = '[aria-label="mods.moreActions"]') => {
      const trigger = host.querySelector<HTMLElement>(selector)!
      // 常用操作已提为标题栏图标按钮，直接点击；其余仍走更多操作菜单。
      const direct = host.querySelector<HTMLButtonElement>(
        `.mods-heading button[aria-label="${label}"]`,
      )
      if (direct && selector === '[aria-label="mods.moreActions"]') {
        await act(async () => direct.click())
        return
      }
      await act(async () => {
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      const action = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (item) => item.textContent === label,
      )!
      await act(async () => action.click())
    }
    const dialogButton = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('.dialog button')].find(
        (b) => b.textContent?.trim() === label,
      )!
    const exportSpy = vi.spyOn(api, 'exportModpack')
    await menuAction('mods.exportPack')
    expect(document.querySelector('.dialog')?.textContent).toContain('mods.shareCounts')
    await act(async () => dialogButton('common.cancel').click())
    expect(exportSpy).not.toHaveBeenCalled()
    exportSpy.mockRestore()
    const current = { number: 1, timestamp: 0, pack, locks: null }
    const importSpy = vi.spyOn(api, 'importModpack').mockResolvedValueOnce({
      token: 'collision',
      current,
      candidate: pack,
      locks: null,
      items: [],
    })
    const updateSpy = vi.spyOn(api, 'updateModpack').mockResolvedValueOnce(pack)
    await menuAction('mods.importPack', '.mods-pack')
    expect(dialogButton('mods.applyUpdate').disabled).toBe(true)
    await act(async () => dialogButton('mods.importCopy').click())
    expect(updateSpy).toHaveBeenCalledWith(game, 'collision', false, 'mods.copyName')
    updateSpy.mockRestore()
    importSpy.mockRestore()
    const historySpy = vi
      .spyOn(api, 'modpackHistory')
      .mockResolvedValueOnce([current, { ...current, number: 2 }])
    const previewSpy = vi.spyOn(api, 'previewRollback').mockResolvedValue({
      token: 'restore',
      current: { ...current, number: 2 },
      candidate: pack,
      locks: null,
      items: [],
    })
    const restoreSpy = vi.spyOn(api, 'rollbackModpack').mockResolvedValueOnce([pack])
    await menuAction('mods.history')
    const restoreButton = () =>
      [...host.querySelectorAll('button')].find(
        (b) => !b.disabled && b.textContent === 'mods.rollback',
      )!
    await act(async () => restoreButton().click())
    await act(async () => dialogButton('common.cancel').click())
    expect(restoreSpy).not.toHaveBeenCalled()
    await act(async () => restoreButton().click())
    await act(async () => dialogButton('mods.restoreConfirm').click())
    expect(restoreSpy).toHaveBeenCalledWith(game, pack.name, 1, 'restore')
    historySpy.mockRestore()
    previewSpy.mockRestore()
    restoreSpy.mockRestore()
    const missingCheck = vi.spyOn(api, 'checkModpack').mockResolvedValueOnce(
      ['steam:1001', 'local:x.mod', 'paradox:3'].map((id, i) => ({
        id,
        revision: 'demo:1',
        status: 'missing' as const,
        expected: null,
        actual: null,
        detail: null,
        taskId: i === 2 ? 'tracked' : null,
      })),
    )
    const batch = vi.spyOn(api, 'trackMissing')
    await menuAction('mods.checkPack')
    await act(async () => button('mods.trackAll').click())
    expect(batch).toHaveBeenCalledWith(game, pack, 'demo:1', ['steam:1001'])
    batch.mockRestore()
    missingCheck.mockRestore()
    expect(host.textContent).toContain('mods.checkSummary')
    await act(async () => button('mods.recheck').click())
    expect(host.textContent).toContain('mods.checkLocal')
    const recheck = vi.spyOn(api, 'checkModpack')
    const catalog = vi.spyOn(api, 'loadMods')
    try {
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
      })
      expect(recheck).not.toHaveBeenCalled()
      catalog.mockResolvedValueOnce({
        ...initial,
        mods: [...initial.mods, { ...initial.mods[0], id: 'steam:123456' }],
      })
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
      })
      expect(recheck).toHaveBeenCalledExactlyOnceWith(game, pack)
    } finally {
      catalog.mockRestore()
      recheck.mockRestore()
    }
    let late: Parameters<typeof api.analyzeMods>[5] = () => {}
    let finish: () => void = () => {}
    const pending = vi
      .spyOn(api, 'analyzeMods')
      .mockImplementationOnce(async (_game, _pack, _id, _deep, _force, notify) => {
        late = notify
        notify({ modId: 'demo', files: 12, reused: 5 })
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return {
          issues: [],
          warnings: ['obsolete'],
          orderChanges: [],
          suggestedOrder: null,
          conflicts: [],
        }
      })
    await menuAction('mods.analyze')
    expect(host.textContent).toContain('mods.scanProgress')
    await act(async () => button('common.cancel').click())
    pending.mockRestore()
    await menuAction('mods.deepAnalyze')
    await act(async () => {
      late({ modId: 'old', files: 50, reused: 10 })
      finish()
    })
    expect(host.textContent).not.toContain('obsolete')
    expect(host.textContent).not.toContain('mods.scanTotals')
    expect(host.querySelector('.mods-events')?.textContent).toContain('events/demo_0.txt:4')
    expect(host.querySelector('.mods-events')?.textContent).toContain('mods.eventWithin')
    expect(host.textContent).toContain('mods.focusTitle')
    expect(host.textContent).toContain('mods.localisationTitle')
    expect(host.textContent).toContain('mods.severity.high')
    expect(host.querySelectorAll('.mods-comparison mark')).toHaveLength(4)
    await act(async () => button('mods.fullScan').click())
    expect(host.textContent).toContain('mods.focusTitle')
    await menuAction('mods.analyze')
    expect(host.querySelector('.mods-events')).toBeNull()
    expect(host.textContent).toContain('mods.analysisCounts')
    const enable = host.querySelector<HTMLButtonElement>(
      '.mods-installed [aria-label="mods.addToPack"]',
    )!
    expect(enable.disabled).toBe(false)
    const search = host.querySelector<HTMLInputElement>('.mods-editor-toolbar input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        initial.mods[1].id,
      )
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelectorAll('.mods-installed li')).toHaveLength(1)
    await act(async () => enable.click())
    expect(host.textContent).not.toContain('mods.checkSummary')
    expect(host.querySelector('.mods-installed li')).toBeNull()
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('.mods-search [aria-label="mods.clearSearch"]')!
        .click(),
    )
    expect(host.querySelectorAll('.mods-installed li')).toHaveLength(1)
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

it('首页按配置刷新，编辑草稿不会改变启用列表', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const game = 'Hearts of Iron IV'
  const watch = vi.spyOn(files, 'watchModFiles')
  const spy = vi.spyOn(api, 'readActiveMods')
  try {
    await act(async () =>
      root.render(
        <ActiveModsView
          game={game}
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          onLaunchCurrent={() => {}}
          errorMessage={String}
        />,
      ),
    )
    expect(host.querySelector('.mods-editor')).toBeNull()
    expect(host.textContent).toContain('Demo interface')
    const switches = () => host.querySelectorAll<HTMLButtonElement>('.mods-current [role="switch"]')
    expect(switches()).toHaveLength(2)
    const selectedTab = () =>
      host.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')!
    expect(selectedTab().value).toBe('mods')
    await act(async () => {
      selectedTab().focus()
      selectedTab().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      )
    })
    expect(selectedTab().value).toBe('enabled')
    expect(document.activeElement).toBe(selectedTab())
    expect(switches()).toHaveLength(1)
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="radio"][value="mods"]')!.click(),
    )
    expect(switches()).toHaveLength(2)
    expect(switches()[0].getAttribute('aria-checked')).toBe('true')
    await act(async () => switches()[1].click())
    expect(switches()[1].getAttribute('aria-checked')).toBe('true')
    await act(async () => switches()[1].click())
    expect(switches()[1].getAttribute('aria-checked')).toBe('false')
    const sync = host.querySelector<HTMLButtonElement>('button[aria-label="mods.syncSteam"]')!
    await act(async () => sync.click())
    expect(host.textContent).toContain('mods.waitingInstall')
    expect(switches()).toHaveLength(3)
    expect(switches()[2].disabled).toBe(true)
    const active = await api.readActiveMods(game)
    const installed = { ...active!.mods[0], id: 'steam:1002', name: 'New download' }
    spy.mockResolvedValueOnce({ ...active!, mods: [...active!.mods, installed] })
    await act(async () => {
      watch.mock.calls.at(-1)![1]({ game: 'Hearts of Iron IV', catalog: true, active: true })
    })
    expect(spy).toHaveBeenLastCalledWith(game, undefined)
    expect(host.textContent).toContain('New download')
    expect(host.textContent).not.toContain('mods.waitingInstall')
    expect(switches()[2].disabled).toBe(false)
    expect(switches()[2].getAttribute('aria-checked')).toBe('false')
    spy.mockResolvedValueOnce({
      revision: 'external',
      configured: true,
      mods: [],
      warnings: [],
      subscriptions: null,
      entries: [{ id: null, reference: 'mod/external.mod', name: 'External', available: true }],
      packs: [],
    })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(host.textContent).toContain('External')
    expect(host.textContent).not.toContain('mods.waitingInstall')
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="radio"][value="packs"]')!.click(),
    )
    expect(host.querySelector('.mods-pack-empty')?.textContent).toContain('mods.emptyPacks')
    expect(host.querySelector('.mods-pack-card')).toBeNull()
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(host.querySelector('.mods-pack-card .mods-card-info h2')).not.toBeNull()
    expect(host.querySelector('.mods-pack-empty')).toBeNull()
    await act(async () => host.querySelector<HTMLButtonElement>('.mods-cover')!.click())
    expect(host.querySelector('.mods-current')).toBeNull()
    expect(host.querySelector('.mods-editor')).not.toBeNull()
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(host.querySelector('.mods-cards')).not.toBeNull()
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="radio"][value="mods"]')!.click(),
    )
    expect(host.textContent).toContain('Demo interface')
  } finally {
    spy.mockRestore()
    await act(async () => root.unmount())
    watch.mockRestore()
    host.remove()
  }
})

it('运行中保留模组浏览，退出后恢复当前组合启动', async () => {
  installMockHost()
  const host = document.createElement('div')
  const root = createRoot(host)
  const launch = vi.fn()
  const render = (running: boolean, launching = false) =>
    act(async () =>
      root.render(
        <ActiveModsView
          game="Stellaris"
          launching={launching}
          running={running}
          onBack={() => {}}
          onLaunch={() => {}}
          onLaunchCurrent={launch}
          errorMessage={String}
        />,
      ),
    )
  const action = () => host.querySelector<HTMLButtonElement>('.mods-heading .btn-primary')!
  try {
    await render(false, true)
    expect(host.querySelectorAll('[role="radio"]:disabled')).toHaveLength(5)
    await render(true)
    expect(action().disabled).toBe(true)
    expect(action().textContent).toContain('home.running')
    expect(host.querySelector<HTMLButtonElement>('[role="radio"][value="enabled"]')!.disabled).toBe(
      false,
    )
    action().click()
    expect(launch).not.toHaveBeenCalled()
    await render(false)
    action().click()
    expect(launch).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
  }
})

it('主页拖拽提交完整顺序，筛选和集合型游戏禁用拖拽', async () => {
  installMockHost()
  const game = 'Stellaris'
  const initial = await api.readActiveMods(game)
  await api.toggleActiveMod(
    game,
    initial!.entries.map((entry) => entry.reference),
    { enableId: 'steam:1001' },
  )
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const render = (cities: boolean) =>
    act(async () =>
      root.render(
        <ActiveModsView
          key={String(cities)}
          game={game}
          cities={cities}
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          onLaunchCurrent={() => {}}
          errorMessage={String}
        />,
      ),
    )
  try {
    await render(false)
    expect(host.querySelector('[draggable="true"]')).toBeNull()
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role="radio"][value="enabled"]')!.click(),
    )
    const rows = host.querySelectorAll('.mods-item')
    const drag = new Event('dragstart', { bubbles: true })
    Object.assign(drag, { dataTransfer: { setData: vi.fn() } })
    await act(async () => {
      rows[1].dispatchEvent(drag)
      rows[0].dispatchEvent(new Event('drop', { bubbles: true }))
    })
    const result = await api.readActiveMods(game)
    expect(result!.entries.map((entry) => entry.id)).toEqual(['steam:1001', 'local:demo.mod'])
    expect(host.querySelector('.mods-item')).toBe(rows[1])
    await chooseSteam(host)
    expect(host.querySelectorAll('.mods-item')).toHaveLength(1)
    expect(host.querySelector('[draggable="true"]')).toBeNull()
    await render(true)
    expect(host.querySelector('[draggable="true"]')).toBeNull()
    expect(host.querySelector('.mods-order')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('已安装模组保留工坊与目录入口，退订弹窗默认保留副本并允许改为移除', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const game = 'Hearts of Iron IV'
  const remove = vi.spyOn(api, 'removeMod').mockResolvedValue([])
  const webpage = vi.spyOn(api, 'openModPage').mockResolvedValue(undefined)
  const folder = vi.spyOn(api, 'openModFolder').mockResolvedValue(undefined)
  const click = async (key: string, container: Element = host) => {
    const button = [...container.querySelectorAll('button')].find(
      (value) => value.textContent === key || value.getAttribute('aria-label') === key,
    )!
    await act(async () => button.click())
  }
  try {
    await act(async () =>
      root.render(
        <ActiveModsView
          game={game}
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          onLaunchCurrent={() => {}}
          errorMessage={String}
        />,
      ),
    )
    const open = async () =>
      act(async () =>
        [...host.querySelectorAll<HTMLButtonElement>('.mods-item-heading')]
          .find((item) => item.textContent?.includes('Demo expansion'))!
          .click(),
      )
    await click('mods.viewWorkshop')
    expect(document.querySelector('.mods-detail')).toBeNull()
    await open()
    expect(webpage).toHaveBeenCalledWith(game, 'steam', '1001')
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('.mods-detail button[aria-label="mods.openFolder"]')!
        .click(),
    )
    expect(folder).toHaveBeenCalledWith(game, 'steam:1001')
    await click('mods.unsubscribe', document.body)
    const dialog = () => document.querySelector('[role="dialog"]')!
    const radios = () => dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')
    expect(radios()[1].checked).toBe(true)
    await click('common.cancel', dialog())
    expect(remove).not.toHaveBeenCalled()
    await open()
    await click('mods.unsubscribe', document.body)
    await act(async () => radios()[0].click())
    await click('mods.unsubscribe', dialog())
    expect(remove).toHaveBeenCalledWith(game, 'steam:1001', expect.any(Array), false)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    remove.mockRestore()
    webpage.mockRestore()
    folder.mockRestore()
  }
})

it('工坊离线时在结果区提示，重试成功后恢复列表', async () => {
  let finish!: (page: Awaited<ReturnType<typeof api.searchWorkshop>>) => void
  const query = vi
    .spyOn(api, 'searchWorkshop')
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
  const view = await renderWorkshop(true, 'Stellaris')
  try {
    const failure = view.host.querySelector('.workshop-results .workshop-failure')!
    expect(failure.querySelector('[role="alert"]')?.textContent).toContain('workshop.failed')
    expect(failure.querySelector('.workshop-offline')).not.toBeNull()
    await act(async () => failure.querySelector('button')!.click())
    expect(query).toHaveBeenCalledTimes(2)
    expect(failure.querySelector('button')?.disabled).toBe(true)
    expect(failure.querySelector('button')?.getAttribute('aria-busy')).toBe('true')
    await act(async () => finish({ items: [], total: 0 }))
    expect(view.host.querySelector('.workshop-failure')).toBeNull()
    expect(view.host.querySelector('.mods-empty')).not.toBeNull()
  } finally {
    await view.close()
    query.mockRestore()
  }
})

async function renderWorkshop(supported = true, game = 'Hearts of Iron IV') {
  const host = document.createElement('div')
  const root = createRoot(host)
  const onSubscribed = vi.fn()
  function Browser() {
    const [selected, setSelected] = useState<api.WorkshopItem | null>(null)
    return (
      <SteamWorkshop
        selected={selected}
        onSelect={setSelected}
        game={game}
        visible
        supported={supported}
        installed={new Map()}
        subscriptions={null}
        locked={false}
        errorMessage={String}
        onSubscribed={onSubscribed}
      />
    )
  }
  await act(async () => root.render(<Browser />))
  async function search(query: string) {
    const input = host.querySelector('input')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  }
  return { host, search, onSubscribed, close: () => act(async () => root.unmount()) }
}

it('工坊丢弃旧查询，订阅失败保留结果，重试成功后同步订阅列表', async () => {
  const item = {
    id: '123',
    title: 'Fresh',
    tags: [],
    description: '',
    subscribed: false,
    updated: 0,
    preview: null,
  }
  let finish!: (page: Awaited<ReturnType<typeof api.searchWorkshop>>) => void
  const query = vi
    .spyOn(api, 'searchWorkshop')
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValue({ total: 1, items: [item] })
  const subscribe = vi
    .spyOn(api, 'subscribeMod')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(['123'])
  const view = await renderWorkshop()
  try {
    expect(view.host.querySelector('.workshop-results')?.getAttribute('aria-busy')).toBe('true')
    expect(
      view.host.querySelectorAll('.workshop-placeholders .workshop-card-actions'),
    ).toHaveLength(12)
    await view.search('Fresh')
    expect(view.host.querySelector('.workshop-placeholders')).toBeNull()
    await view.search('Fresh')
    expect(query).toHaveBeenCalledTimes(2)
    await act(async () =>
      view.host.querySelector<HTMLButtonElement>('[aria-label="mods.refresh"]')!.click(),
    )
    expect(query).toHaveBeenCalledTimes(3)
    expect(query).toHaveBeenLastCalledWith(
      'Hearts of Iron IV',
      expect.objectContaining({ query: 'Fresh', sort: 'relevant' }),
    )
    await act(async () => finish({ total: 0, items: [] }))
    expect(view.host.querySelector('strong')?.textContent).toBe('Fresh')
    const action = view.host.querySelector<HTMLButtonElement>('.workshop-card-actions button')!
    await act(async () => action.click())
    expect(view.host.querySelector('[role=alert]')?.textContent).toContain('offline')
    expect(view.onSubscribed).not.toHaveBeenCalled()
    await act(async () => action.click())
    expect(view.onSubscribed).toHaveBeenCalledWith(['123'])
    expect(view.host.querySelector('[role=alert]')).toBeNull()
  } finally {
    await view.close()
    query.mockRestore()
    subscribe.mockRestore()
  }
})

it.each([true, false])(
  'Steam 查询不可用时通过链接查看公开页面，客户端支持为 %s',
  async (supported) => {
    const query = vi.spyOn(api, 'searchWorkshop').mockRejectedValue(new Error('offline'))
    const lookup = vi.spyOn(api, 'lookupWorkshop').mockResolvedValue({ id: '123', title: 'Public' })
    const view = await renderWorkshop(supported)
    try {
      await view.search('https://steamcommunity.com/sharedfiles/filedetails/?id=123')
      expect(query).toHaveBeenCalledTimes(supported ? 2 : 0)
      expect(lookup).toHaveBeenCalledWith('Hearts of Iron IV', '123')
      expect(view.host.querySelector('strong')?.textContent).toBe('Public')
      expect(view.host.querySelector('.workshop-card-actions button')?.textContent).toBe(
        'workshop.open',
      )
    } finally {
      await view.close()
      query.mockRestore()
      lookup.mockRestore()
    }
  },
)

it('工坊图片加载后移除骨架并保留图片，卸载时释放临时地址', async () => {
  const originalRevoke = URL.revokeObjectURL
  const revoke = vi.fn()
  URL.revokeObjectURL = revoke
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.notify([{ isIntersecting: true }])
      }
      disconnect() {}
    },
  )
  const load = vi.spyOn(api, 'loadWorkshopPreview').mockResolvedValue('blob:preview')
  const query = vi.spyOn(api, 'searchWorkshop').mockResolvedValue({
    total: 1,
    items: [
      {
        id: '567',
        title: 'Preview',
        description: '',
        preview: 'https://images.steamusercontent.com/ugc/1/test/',
        tags: [],
        updated: 0,
        subscribed: false,
      },
    ],
  })
  const view = await renderWorkshop()
  try {
    await view.search('Preview')
    const frame = view.host.querySelector('.workshop-preview')!
    const image = frame.querySelector('img')!
    expect(frame.querySelector('.skeleton')).not.toBeNull()
    await act(async () => {
      image.dispatchEvent(new Event('load'))
    })
    expect(frame.querySelector('.skeleton')).toBeNull()
    expect(frame.querySelector('img')).toBe(image)
    await act(async () => {
      image.dispatchEvent(new Event('error'))
    })
    expect(frame.textContent).toBe('P')
  } finally {
    await view.close()
    query.mockRestore()
    load.mockRestore()
    URL.revokeObjectURL = originalRevoke
    vi.unstubAllGlobals()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  }
  expect(revoke).toHaveBeenCalledWith('blob:preview')
})

it('整合包补全先预览，跨游戏保留选择，重试只提交失败项', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const game = 'Hearts of Iron IV'
  const initial = await loadMods(game)
  const pack = { name: 'Demo', modIds: ['steam:1001', 'steam:111', 'steam:222', 'local:missing'] }
  const load = vi
    .spyOn(api, 'loadMods')
    .mockResolvedValue({ ...initial, packs: [pack], canSubscribe: true })
  const sync = vi
    .spyOn(api, 'steamSubscriptions')
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(['111'])
  const send = vi
    .spyOn(api, 'subscribeMod')
    .mockResolvedValueOnce(['111'])
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(['111', '222'])
  const button = (key: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === key)!
  function Probe({ name }: { name: string }) {
    const queue = useInstallQueue(name)
    return <div>{queue.items.map((item) => item.id).join(',')}</div>
  }
  const render = () =>
    act(async () =>
      root.render(
        <ModsView
          game={game}
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          errorMessage={String}
        />,
      ),
    )
  try {
    await render()
    await act(async () => button('workshop.fill').click())
    expect(document.querySelectorAll('.install-row')).toHaveLength(2)
    expect(send).not.toHaveBeenCalled()
    await act(async () => root.render(<Probe name="other" key="other" />))
    expect(host.textContent).toBe('')
    await act(async () => root.render(<Probe name={game} key={game} />))
    expect(host.textContent).toBe('111,222')
    await render()
    await act(async () => button('workshop.fill').click())
    await act(async () => button('workshop.confirm').click())
    expect(document.querySelectorAll('.install-row')).toHaveLength(1)
    expect(document.querySelector('.install-row')?.textContent).toContain('offline')
    await act(async () => button('workshop.retryCount').click())
    expect(send.mock.calls.map((call) => call[1])).toEqual(['111', '222', '222'])
    expect(document.querySelector('.install-row')).toBeNull()
    expect(pack.modIds).toEqual(['steam:1001', 'steam:111', 'steam:222', 'local:missing'])
  } finally {
    await act(async () => root.unmount())
    host.remove()
    load.mockRestore()
    sync.mockRestore()
    send.mockRestore()
  }
})

it('详情保留工坊快照，失败重试按编号补全且不触发订阅', async () => {
  const entry = {
    id: '12345',
    title: 'Demo',
    description: '[b]Overview[/b] <script>test</script>',
    preview: null,
    tags: ['History'],
    updated: 1700000000,
    subscribed: false,
  }
  const query = vi
    .spyOn(api, 'searchWorkshop')
    .mockResolvedValueOnce({ items: [entry], total: 1 })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      items: [
        {
          ...entry,
          details: {
            ownerId: '12345678901234567',
            created: 1680000000,
            size: 1048576,
            votesUp: 9,
            votesDown: 1,
            subscribers: 17,
            visitors: 30,
            favorites: 0,
            children: ['456'],
            previews: ['first', 'second'],
          },
        },
      ],
      total: 1,
    })
  const subscribe = vi.spyOn(api, 'subscribeMod').mockResolvedValue(['12345'])
  const lookup = vi
    .spyOn(api, 'lookupWorkshop')
    .mockResolvedValue({ id: '456', title: 'Required Mod' })
  const open = vi.spyOn(api, 'openModPage').mockResolvedValue()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  const view = await renderWorkshop(true, 'Detail test')
  try {
    await act(async () => view.host.querySelector<HTMLButtonElement>('.workshop-show')!.click())
    const detail = view.host.querySelector('.workshop-detail')!
    expect(detail.querySelector('h2')?.textContent).toBe('Demo')
    expect(detail.querySelector('.workshop-description strong')?.textContent).toBe('Overview')
    expect(detail.querySelector('script')).toBeNull()
    expect(detail.querySelector('[role="alert"]')).not.toBeNull()
    await act(async () => detail.querySelector<HTMLButtonElement>('[role="alert"] button')!.click())
    expect(query).toHaveBeenLastCalledWith(
      'Detail test',
      expect.objectContaining({ query: '12345', page: 1 }),
    )
    expect(detail.querySelector('.workshop-rating strong')?.textContent).toBe('90%')
    expect(detail.querySelector('.workshop-info')?.textContent).toContain('12345678901234567')
    const thumbnails = detail.querySelectorAll<HTMLButtonElement>('.workshop-thumbnails button')
    await act(async () => thumbnails[1].click())
    await act(async () => detail.querySelector<HTMLButtonElement>('.workshop-cover')!.click())
    const viewer = document.querySelector<HTMLElement>('.image-viewer')!
    const next = viewer.querySelector<HTMLButtonElement>('.image-next')!
    const previous = viewer.querySelector<HTMLButtonElement>('.image-prev')!
    await act(async () => next.click())
    expect(thumbnails[0].getAttribute('aria-pressed')).toBe('true')
    await act(async () => previous.click())
    expect(thumbnails[1].getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(thumbnails[0].getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      viewer.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    })
    expect(thumbnails[1].getAttribute('aria-pressed')).toBe('true')
    await act(async () => viewer.querySelector<HTMLButtonElement>('.image-close')!.click())
    expect(thumbnails[1].getAttribute('aria-pressed')).toBe('true')
    expect(lookup).toHaveBeenCalledWith('Detail test', '456')
    const dependency = detail.querySelector<HTMLButtonElement>('.workshop-related button')!
    expect(dependency.textContent).toBe('Required Mod')
    await act(async () => dependency.click())
    expect(open).toHaveBeenCalledWith('Detail test', 'steam', '456')
    expect(subscribe).not.toHaveBeenCalled()
    await act(async () =>
      detail.querySelector<HTMLButtonElement>('.workshop-acquire button')!.click(),
    )
    expect(subscribe).toHaveBeenCalledWith('Detail test', '12345')
  } finally {
    await view.close()
    open.mockRestore()
    lookup.mockRestore()
    subscribe.mockRestore()
    vi.unstubAllGlobals()
    query.mockRestore()
  }
})
it('模组批量模式整行勾选，完成后恢复详情入口和单项开关', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ActiveModsView
          game="Hearts of Iron IV"
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          onLaunchCurrent={() => {}}
          errorMessage={String}
        />,
      ),
    )
    const toggle = host.querySelector<HTMLButtonElement>('.mods-heading [aria-pressed]')!
    await act(async () => toggle.click())
    expect(host.querySelector('.floating-action-bar')).toBeTruthy()
    const row = host.querySelector<HTMLButtonElement>('.mods-item-heading')!
    await act(async () => row.click())
    expect(row.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector<HTMLInputElement>('.mods-item input')?.checked).toBe(true)
    expect(document.querySelector('.mods-detail')).toBeNull()
    expect(host.querySelector('.mods-item [role=switch]')).toBeNull()
    await act(async () => toggle.click())
    expect(row.getAttribute('aria-haspopup')).toBe('dialog')
    expect(host.querySelector('.floating-action-bar')).toBeNull()
    expect(host.querySelector('.mods-item [role=switch]')).toBeTruthy()
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('主页添加模组打开两条路径对话框，浏览创意工坊切到工坊页签', async () => {
  installMockHost()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ActiveModsView
          game="Hearts of Iron IV"
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          onLaunchCurrent={() => {}}
          errorMessage={String}
        />,
      ),
    )
    expect(host.querySelector('.mods-editor')).toBeNull()
    const panel = await openAddMods(host)
    expect(panel.textContent).toContain('mods.workshopPath')
    expect(panel.textContent).toContain('mods.localImport')
    expect(dialogInput(panel, 'mods.workshopInput')).not.toBeNull()
    expect(dialogInput(panel, 'mods.localName')).not.toBeNull()
    expect(dialogButton(panel, 'mods.importFolder')).not.toBeNull()
    expect(dialogButton(panel, 'mods.importZip')).not.toBeNull()
    expect(panel.textContent).not.toContain('C:\\')
    await act(async () => dialogButton(panel, 'mods.browseWorkshop').click())
    expect(document.querySelector('.dialog')).toBeNull()
    expect(
      host.querySelector('[role="radio"][value="workshop"]')!.getAttribute('aria-checked'),
    ).toBe('true')
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('编辑器预检缺失本地模组时带入标识打开添加对话框', async () => {
  installMockHost()
  const game = 'Hearts of Iron IV'
  const initial = await loadMods(game)
  const pack = { name: initial.packs[0].name, modIds: ['local:msl_local_example.mod'] }
  await saveModpack(game, pack, pack.name)
  const check = vi.spyOn(api, 'checkModpack').mockResolvedValue([
    {
      id: 'local:msl_local_example.mod',
      revision: 'demo:1',
      status: 'missing' as const,
      expected: null,
      actual: null,
      detail: null,
      taskId: null,
    },
  ])
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ModsView
          game={game}
          launching={false}
          onBack={() => {}}
          onLaunch={() => {}}
          errorMessage={String}
        />,
      ),
    )
    await act(async () =>
      host.querySelector<HTMLButtonElement>('.mods-heading [aria-label="mods.checkPack"]')!.click(),
    )
    const importLocal = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'mods.importLocal',
    )!
    await act(async () => importLocal.click())
    const panel = document.querySelector<HTMLElement>('.dialog')!
    expect(dialogInput(panel, 'mods.localName').value).toBe('example')
  } finally {
    check.mockRestore()
    await act(async () => root.unmount())
    host.remove()
    await saveModpack(game, initial.packs[0], initial.packs[0].name)
  }
})
