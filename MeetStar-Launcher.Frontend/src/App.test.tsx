import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import { rememberConsent } from './app/consent'
import App from './App'
import { installMockHost } from './api/mock'
import { writeSelectedGame } from './games/selected-game'
import { writeBackground } from './appearance/wallpaper'
import { introFor } from './pages/home/game-intros'
import { toContentLocale } from './i18n/content-locale'
import { currentLocale, translate } from './i18n'

beforeEach(() => {
  rememberConsent('launcher')
})

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.stubGlobal('matchMedia', () => ({ matches: true }))
vi.mock('./app/useHomeChrome', () => ({ useHomeChrome: () => {} }))
vi.mock('./app/useStartupExperience', () => ({
  useStartupExperience: (ready: boolean) => ready,
}))
vi.mock('./releaseChannel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./releaseChannel')>()),
  requiresStartupNotice: () => false,
}))
vi.mock('./components/ui/Icon', () => ({
  default: ({ name, className }: { name: string; className?: string }) => (
    <span data-icon={name} className={className} aria-hidden="true" />
  ),
}))
vi.mock('./appearance/wallpaper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./appearance/wallpaper')>()),
  loadWallpaper: async () => null,
}))

it('首页一言同日重开保持一致，本地午夜自动更换', async () => {
  installMockHost()
  writeSelectedGame(null)
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date(2026, 11, 26, 23, 59, 59))
  const container = document.createElement('div')
  document.body.appendChild(container)
  let root = createRoot(container)
  const quote = () => container.querySelector('.home-quote')?.textContent

  try {
    await act(async () => root.render(<App />))
    const todayQuote = quote()
    expect(todayQuote).toBeTruthy()

    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<App />))
    expect(quote()).toBe(todayQuote)

    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(quote()).toBeTruthy()
    expect(quote()).not.toBe(todayQuote)
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
    container.remove()
    localStorage.clear()
  }
})

it('游戏设置独占主区，切换游戏保留设置页，返回和移除条目退出', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  localStorage.setItem('meetstar.launches', JSON.stringify([{ name: 'Stellaris', at: 1 }]))
  const bus = await import('./api/bus')
  const subscription = vi.spyOn(bus, 'onAppsChanged')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const click = async (selector: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click())
  }
  try {
    await act(async () => root.render(<App />))
    await click('.game-settings-btn')
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelector('.preferences-game')?.textContent).toBe('Hearts of Iron IV')
    expect(container.querySelector('.home')).toBeNull()
    expect(container.querySelector('.sidebar')).not.toBeNull()
    expect(document.querySelector('.dialog .game-preferences')).toBeNull()
    await click('.preferences-heading button')
    const actions = container.querySelectorAll('.home-mods-actions button')
    expect(actions).toHaveLength(3)
    expect(actions[0].matches('.home-launch-btn')).toBe(true)
    expect(actions[1].matches('.game-management-btn')).toBe(true)
    expect(actions[2].matches('.game-settings-btn')).toBe(true)
    for (const [index, key] of [
      [1, 'game'],
      [2, 'settings'],
    ] as const) {
      expect(actions[index].textContent).toBe('')
      expect(actions[index].getAttribute('aria-label')).toBe(
        translate(currentLocale(), 'sessions.' + key),
      )
    }
    await click('.game-settings-btn')
    await click('.sb-recent-game')
    expect(container.querySelector('.game-settings-page')).not.toBeNull()
    expect(container.querySelector('.preferences-game')?.textContent).toBe('Stellaris')
    await act(async () => subscription.mock.calls.at(-1)![0]([]))
    expect(container.querySelector('.game-preferences')).toBeNull()
    expect(container.querySelector('.home')).not.toBeNull()
    await click('.sb-settings')
    await click('.settings-nav button:nth-of-type(3)')
    expect(container.querySelector('.game-library-label')).not.toBeNull()
    expect(container.querySelector('.settings .ui-select, .game-preferences')).toBeNull()
  } finally {
    subscription.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('等待标题图时不闪现文字，切换游戏后忽略迟到的旧标题图', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  localStorage.setItem('meetstar.launches', JSON.stringify([{ name: 'Stellaris', at: 1 }]))
  const bridge = await import('./api/bridge')
  let finish!: (blob: Blob) => void
  const pending = new Promise<Blob>((resolve) => {
    finish = resolve
  })
  const logo = vi.spyOn(bridge, 'loadGameLogo').mockReturnValueOnce(pending).mockResolvedValue(null)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.home-mark[aria-busy="true"]')).not.toBeNull()
    expect(container.querySelector('.home-mark h1')).toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-recent-game')!.click())
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('Stellaris')
    await act(async () => finish(new Blob()))
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('Stellaris')
  } finally {
    logo.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('「无」档默认不显示游戏背景，开启开关后游戏页恢复显示', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  // 默认关闭：游戏页只有主题底色
  localStorage.setItem(
    'meetstar.background',
    JSON.stringify({ kind: 'grid', opacity: 50, dim: 35, blur: 0 }),
  )
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('Hearts of Iron IV')
    expect(container.querySelector('.backdrop-image')).toBeNull()

    // 开关写入后重挂载：游戏页出现背景图层，副标题仍随语言取介绍
    writeBackground({ kind: 'grid', opacity: 50, showGameArtworkInGrid: true })
    await act(async () => root.unmount())
    const container2 = document.createElement('div')
    document.body.appendChild(container2)
    const root2 = createRoot(container2)
    try {
      await act(async () => root2.render(<App />))
      expect(container2.querySelector('.backdrop-image')).not.toBeNull()
    } finally {
      await act(async () => root2.unmount())
      container2.remove()
    }
  } finally {
    container.remove()
    localStorage.clear()
  }
})

it('「无」档只在游戏页显示游戏背景，导航返回与整合包离开确认一致', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  // 开启「无」档游戏背景开关，用例核对的是开启后的背景与导航行为
  writeBackground({ kind: 'grid', opacity: 50, showGameArtworkInGrid: true })
  localStorage.setItem('meetstar.launches', JSON.stringify([{ name: 'Stellaris', at: 1 }]))
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const confirmLeave = vi.spyOn(window, 'confirm').mockReturnValue(false)

  const click = async (selector: string) => {
    const button = container.querySelector<HTMLButtonElement>(selector)
    expect(button).not.toBeNull()
    await act(async () => button!.click())
  }
  // Esc 走真实冒泡链：body（ModsView 弹窗监听）→ window（App 全局监听）
  const back = async () => {
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
  }
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('Hearts of Iron IV')
    // 副标题随界面语言取中英介绍，本用例核对的是背景与导航，按当前语言校验对应文案
    const tagline = container.querySelector('.home-tagline')?.textContent
    expect(tagline?.length).toBeGreaterThan(10)
    expect(tagline).toBe(introFor('Hearts of Iron IV', toContentLocale(currentLocale())))
    expect(container.querySelector('.backdrop-image')).not.toBeNull()
    expect(container.querySelector('.sb-home')?.getAttribute('aria-selected')).toBe('false')
    await click('.game-management-btn')
    await click('.game-management [data-section="mods"]')
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelector('.mods-current')).not.toBeNull()
    expect(container.querySelector('.mods-editor')).toBeNull()
    await click('[role="radio"][value="packs"]')
    await click('.mods-cover')
    expect(container.querySelector('.mods-editor')).not.toBeNull()
    expect(container.querySelector('.backdrop-image')).toBeNull()
    expect(container.querySelector('.window.has-page-surfaces')).not.toBeNull()
    expect(container.querySelector('.backdrop')).not.toBeNull()

    const main = container.querySelector<HTMLElement>('.main')!
    main.scrollTop = 240
    await click('.mods-installed .mods-item-actions > button')
    await click('.sb-home')
    expect(confirmLeave).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.mods-editor')).not.toBeNull()
    expect(main.scrollTop).toBe(240)
    await back()
    expect(confirmLeave).toHaveBeenCalledTimes(2)
    expect(container.querySelector('.mods-editor')).not.toBeNull()
    expect(container.querySelector('.backdrop-image')).toBeNull()

    confirmLeave.mockReturnValue(true)
    await click('.sb-settings-slot button:nth-child(2)')
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelector('.mods-editor')).toBeNull()
    expect(main.scrollTop).toBe(0)
    expect(
      container
        .querySelector('.sb-settings-slot button:nth-child(2)')
        ?.getAttribute('aria-selected'),
    ).toBe('true')
    expect(container.querySelector('.backdrop')).not.toBeNull()
    expect(container.querySelector('.backdrop-image')).toBeNull()
    main.scrollTop = 80
    await back()
    expect(container.querySelector('.home')).not.toBeNull()
    expect(container.querySelector('.backdrop-image')).not.toBeNull()
    // 回到先前的库视图条目，滚动位置随条目恢复（弹窗时代弹窗不再随之重开）
    expect(main.scrollTop).toBe(240)

    await click('.game-management-btn')
    await click('.game-management [data-section="mods"]')
    expect(container.querySelector('.mods-current')).not.toBeNull()
    expect(main.scrollTop).toBe(240)
    await click('.sb-toggle-row')
    expect(container.querySelector('.sidebar:not(.collapsed)')).not.toBeNull()
    await act(async () => {
      container
        .querySelector('.sb-scrim')!
        .dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 120 }))
    })
    expect(container.querySelector('.sidebar.collapsed')).not.toBeNull()
    expect(main.scrollTop).toBe(360)
    await click('.sb-recent-game')
    expect(container.querySelector('.game-management .settings-head h1')?.textContent).toBe(
      'Stellaris',
    )
    expect(container.querySelector('.mods-current')).not.toBeNull()
    await click('[data-section="info"]')
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelectorAll('.game-metrics > div')).toHaveLength(4)
    await click('.preferences-heading button')
    expect(container.querySelector('.game-management')).toBeNull()
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('Stellaris')
    expect(container.querySelector('.home-tagline')?.textContent).toBe(
      introFor('Stellaris', toContentLocale(currentLocale())),
    )
    expect(container.querySelector('.sb-recent-game')?.getAttribute('aria-selected')).toBe('true')
    for (const selector of ['.sb-collection', '.sb-settings']) {
      await click(selector)
      expect(container.querySelector('.backdrop')).not.toBeNull()
      expect(container.querySelector('.backdrop-image')).toBeNull()
      await back()
      expect(container.querySelector('.backdrop-image')).not.toBeNull()
    }
    await click('.sb-home')
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('MeetStar Launcher')
    expect(container.querySelector('.sb-home')?.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('.sb-recent-game')?.getAttribute('aria-selected')).toBe('false')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    confirmLeave.mockRestore()
    localStorage.clear()
  }
})

it('关于页独立展示团队和 B 站入口，头像缺失时保留骨架', async () => {
  installMockHost()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  try {
    await act(async () => root.render(<App />))
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-settings')!.click())
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.settings-nav button:last-child')!.click(),
    )
    const card = container.querySelector('.about-page > .settings-card.about-team')!
    expect(Array.from(card.querySelectorAll('li'), (item) => item.textContent)).toEqual([
      'kojo-joly',
      'Wuchang325',
    ])
    expect(card.querySelectorAll('.skeleton--circle')).toHaveLength(2)
    const [first, second] = card.querySelectorAll('img')
    expect(first.src).toContain('github.com/kojo-joly.png')
    await act(async () => {
      first.dispatchEvent(new Event('load'))
      second.dispatchEvent(new Event('error'))
    })
    expect(first.hidden).toBe(false)
    expect(second.hidden).toBe(true)
    expect(card.querySelectorAll('.skeleton--circle')).toHaveLength(1)
    await act(async () => first.click())
    expect(open).toHaveBeenLastCalledWith(
      'https://github.com/kojo-joly',
      '_blank',
      'noopener,noreferrer',
    )
    await act(async () => second.closest('button')!.click())
    expect(open).toHaveBeenLastCalledWith(
      'https://github.com/Wuchang325',
      '_blank',
      'noopener,noreferrer',
    )
    const link = (name: string) =>
      card.querySelector<HTMLButtonElement>(`.team-links button[aria-label="${name}"]`)!
    expect(link('GitHub').textContent).toBe('')
    expect(link('GitHub').title).toBe('GitHub')
    await act(async () => link('GitHub').click())
    expect(open).toHaveBeenLastCalledWith(
      'https://github.com/MeetStar-Team',
      '_blank',
      'noopener,noreferrer',
    )
    await act(async () => link('Bilibili').click())
    expect(open).toHaveBeenCalledWith('https://b23.tv/syUbsyQ', '_blank', 'noopener,noreferrer')
    const tabs = container.querySelectorAll<HTMLButtonElement>('.settings-nav button')
    await act(async () => tabs[0].click())
    await act(async () => tabs[tabs.length - 1].click())
    const avatars = container.querySelectorAll('.team-avatar img')
    expect(avatars[0]).toBe(first)
    expect(avatars[1]).not.toBe(second)
    expect(container.querySelectorAll('.team-avatar .skeleton--circle')).toHaveLength(1)
  } finally {
    open.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('纯自绘保留圆角，切换系统标题栏时保留账户和主题入口', async () => {
  installMockHost()
  const preview = vi.spyOn(await import('./api/windowApi'), 'previewWindowRadius')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const click = async (selector: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click())
  }
  try {
    await act(async () => root.render(<App />))
    await click('.sb-settings')
    await click('.window-settings [value="custom"]')
    const slider = container.querySelector<HTMLInputElement>('.window-settings input')!
    expect(slider.value).toBe('8')
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '22')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      slider.dispatchEvent(new Event('pointerup', { bubbles: true }))
    })
    expect(preview).toHaveBeenCalledWith(22)
    expect(document.body.style.clipPath).toBe('border-box')
    expect(document.documentElement.style.getPropertyValue('--window-radius')).toBe('22px')
    for (const mode of ['system', 'customShadow']) {
      await click(`.window-settings [value="${mode}"]`)
      expect(container.querySelector('.window-settings input')).toBeNull()
      expect(document.body.style.clipPath).toBe('')
      expect(document.documentElement.style.getPropertyValue('--window-radius')).toBe('')
      expect(container.querySelector('.titlebar')?.hasAttribute('data-system-frame')).toBe(
        mode === 'system',
      )
      expect(container.querySelector('.title-account')).not.toBeNull()
      expect(container.querySelector('.title-theme')).not.toBeNull()
    }
    await click('.window-settings [value="custom"]')
    expect(document.body.style.clipPath).toBe('border-box')
    expect(document.documentElement.style.getPropertyValue('--window-radius')).toBe('22px')
  } finally {
    preview.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('透明模式下设置、游戏库和任务中心底色跟随浓度滑杆，切换背景后移除底色', async () => {
  installMockHost()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const click = async (selector: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>(selector)!.click())
  }
  try {
    await act(async () => root.render(<App />))
    await click('.sb-settings')
    await click('.settings button[value="none"]')
    const veil = container.querySelector<HTMLElement>('.surface-veil')!
    for (const value of [0, 50, 100]) {
      const slider = container.querySelector<HTMLInputElement>('.wallpaper .set-range input')!
      const saved = localStorage.getItem('meetstar.background')
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          slider,
          value,
        )
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(veil.style.opacity).toBe(String(value / 100))
      expect(localStorage.getItem('meetstar.background')).toBe(saved)
      await act(async () => {
        slider.dispatchEvent(new Event('pointerup', { bubbles: true }))
      })
      expect(JSON.parse(localStorage.getItem('meetstar.background')!).opacity).toBe(value)
      await click('.sb-collection')
      expect(container.querySelector('.collection')).not.toBeNull()
      expect(veil.style.opacity).toBe(String(value / 100))
      await click('.sb-settings-slot button:nth-child(2)')
      await act(() => vi.dynamicImportSettled())
      expect(container.querySelector('.task-center')).not.toBeNull()
      expect(veil.style.opacity).toBe(String(value / 100))
      await click('.sb-settings')
    }
    await click('.settings button[value="grid"]')
    expect(container.querySelector('.wallpaper .set-range input')).toBeNull()
    expect(container.querySelector('.wallpaper-option [role="switch"]')).not.toBeNull()
    expect(
      container.querySelector<HTMLElement>('.window')?.style.getPropertyValue('--chrome-opacity'),
    ).toBe('60%')
    expect(container.querySelector('.wallpaper-preview')).toBeNull()
    for (const selector of [
      '.sb-settings',
      '.sb-collection',
      '.sb-settings-slot button:nth-child(2)',
    ]) {
      await click(selector)
      expect(veil.style.opacity).toBe('0')
      expect(
        container.querySelector<HTMLElement>('.window')?.style.getPropertyValue('--chrome-opacity'),
      ).toBe('60%')
    }
    await click('.sb-settings')
    await click('.settings button[value="none"]')
    expect(container.querySelector<HTMLInputElement>('.wallpaper .set-range input')?.value).toBe(
      '100',
    )
    expect(veil.style.opacity).toBe('1')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('主题切换记录来源主题并由 CSS 在揭示结束后换图标', async () => {
  installMockHost()
  localStorage.setItem('meetstar.theme', 'light')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    const button = container.querySelector<HTMLButtonElement>('.title-theme')!
    expect(button.querySelector('.title-theme-icon-moon')?.getAttribute('data-icon')).toBe(
      'moon-filled',
    )
    expect(button.querySelector('.title-theme-icon-sun')?.getAttribute('data-icon')).toBe(
      'sun-filled',
    )
    const label = button.getAttribute('aria-label')

    await act(async () => button.click())
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.themeFrom).toBe('light')
    expect(button.getAttribute('aria-label')).not.toBe(label)
    // 两个图标同时留在 DOM 里，由根主题与 data-theme-from 决定显示哪一个
    expect(button.querySelectorAll('.title-theme-icon')).toHaveLength(2)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    delete document.documentElement.dataset.themeFrom
    localStorage.clear()
  }
})

it('设置分区更新内容、滚动位置并记住最后一次手动选择', async () => {
  installMockHost()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => root.render(<App />))
    const settings = container.querySelector<HTMLButtonElement>('.sb-settings')!
    await act(async () => settings.click())
    const content = container.querySelector<HTMLElement>('#settings-panel')!
    const buttons = container.querySelectorAll<HTMLButtonElement>('.settings-nav button')
    const title = () => container.querySelector('.settings-section-title')?.textContent
    expect(title()).toBe(buttons[0].textContent)
    for (const value of ['dark', 'solid']) {
      const option = content.querySelector<HTMLButtonElement>(`[role="radio"][value="${value}"]`)!
      await act(async () => option.click())
      expect(option.getAttribute('aria-checked')).toBe('true')
      expect(option.parentElement?.querySelectorAll('[aria-checked="true"]')).toHaveLength(1)
    }
    expect(content.querySelector('.wallpaper-preview')).toBeNull()
    expect(content.querySelector('.wallpaper-actions button')).not.toBeNull()

    content.scrollTop = 120
    await act(async () => {
      buttons[1].click()
      buttons[5].click()
    })
    expect(title()).toBe(buttons[5].textContent)
    expect(buttons[5].getAttribute('aria-current')).toBe('page')
    expect(content.scrollTop).toBe(0)
    expect(localStorage.getItem('meetstar.settings.section')).toBe('about')

    await act(async () => buttons[4].click())
    expect(content.querySelector('.settings-panel-wide h2')?.textContent).toBe(
      buttons[4].textContent,
    )
  } finally {
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('模组管理中点击首页，确认放弃修改后关闭面板并显示欢迎页', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const confirmLeave = vi.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    await act(async () => root.render(<App />))
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.game-management-btn')!.click(),
    )
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.game-management [data-section="mods"]')!.click(),
    )
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[role="radio"][value="packs"]')!.click(),
    )
    await act(async () => container.querySelector<HTMLButtonElement>('.mods-cover')!.click())
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('.mods-installed .mods-item-actions > button')!
        .click(),
    )
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-home')!.click())
    expect(confirmLeave).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.game-management')).toBeNull()
    expect(container.querySelector('.sb-home')?.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('MeetStar Launcher')
  } finally {
    confirmLeave.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it.each(['settings', 'collection', 'downloads'])(
  '重启忽略旧分区 %s，保留选中的游戏和会话内返回',
  async (view) => {
    installMockHost()
    localStorage.setItem('meetstar.view', view)
    writeSelectedGame('Hearts of Iron IV')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(<App />))
      expect(container.querySelector('.home-mark h1')?.textContent).toBe('Hearts of Iron IV')
      localStorage.removeItem('meetstar.view')
      await act(async () => container.querySelector<HTMLButtonElement>('.sb-collection')!.click())
      expect(container.querySelector('.collection')).not.toBeNull()
      expect(localStorage.getItem('meetstar.view')).toBeNull()
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      })
      expect(container.querySelector('.home-game')).not.toBeNull()
      expect(localStorage.getItem('meetstar.view')).toBeNull()
    } finally {
      await act(async () => root.unmount())
      container.remove()
      localStorage.clear()
    }
  },
)

it('启动期显示骨架占位，就绪后切换为真实视图，侧栏最近游戏先铺骨架行', async () => {
  installMockHost()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  // loadApps 保持 pending：启动骨架与侧栏骨架行可见，真实视图缺席
  const bridge = await import('./api/bridge')
  const originalLoadApps = bridge.loadApps
  let resolveApps: (value: Awaited<ReturnType<typeof bridge.loadApps>>) => void = () => {}
  const loadSpy = vi.spyOn(bridge, 'loadApps').mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveApps = resolve
      }),
  )
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.startup-skeleton .skeleton')).not.toBeNull()
    expect(container.querySelector('.sb-skeleton-row')).not.toBeNull()
    expect(container.querySelector('.home-mark')).toBeNull()

    // 数据到位：骨架整体退场，首页与最近游戏行接替
    loadSpy.mockRestore()
    await act(async () => {
      resolveApps(await originalLoadApps())
    })
    expect(container.querySelector('.startup-skeleton')).toBeNull()
    expect(container.querySelector('.sb-skeleton-row')).toBeNull()
    expect(container.querySelector('.home-mark h1')?.textContent).toBe('MeetStar Launcher')
    expect(container.querySelector('.sb-recent-game')).toBeNull()
  } finally {
    loadSpy.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('三个小图标位置共用 Steam 图标，解码失败时沿用封面', async () => {
  installMockHost()
  writeSelectedGame(null)
  const name = 'Hearts of Iron IV'
  localStorage.setItem('meetstar.launches', JSON.stringify([{ name, at: Date.now() }]))
  const news = await import('./api/news')
  const bridge = await import('./api/bridge')
  const icon = 'data:image/jpeg;base64,/9j/'
  const load = vi.spyOn(bridge, 'loadGameIcon').mockResolvedValue(icon)
  const articles = vi
    .spyOn(news, 'loadNews')
    .mockImplementation(async (game) =>
      game === name ? [{ gid: 'test', title: '更新', date: 1, image: null }] : [],
    )
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    const images = container.querySelectorAll<HTMLImageElement>(
      '.news-cover img, .sb-recent-emblem img, .recent-actions .home-launch-btn img',
    )
    expect(images.length).toBe(3)
    for (const img of images) expect(img.src).toBe(icon)
    await act(async () => images[0].dispatchEvent(new Event('error')))
    expect(images[0].src).toContain('hearts-of-iron-iv.jpg')
  } finally {
    articles.mockRestore()
    load.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it.each([0, 1])('公告配图位于索引 %i 时与对应标题共用一张可点击卡片', async (index) => {
  installMockHost()
  writeSelectedGame('Stellaris')
  const news = await import('./api/news')
  const items = ['最新公告', '上期公告'].map((title, i) => ({
    gid: String(i + 1),
    title,
    date: Math.floor(Date.now() / 1000) - i * 60,
    image: i === index ? 'data:image/png;base64,AA==' : null,
  }))
  const load = vi.spyOn(news, 'loadNews').mockResolvedValue(items)
  const open = vi.spyOn(news, 'openNews').mockResolvedValue()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    await act(async () => container.querySelector<HTMLButtonElement>('.news-toggle')!.click())
    const cards = container.querySelectorAll<HTMLButtonElement>('.news-line')
    const image = container.querySelector<HTMLImageElement>('.news-banner img')!
    expect(image.closest('button')).toBe(cards[index])
    expect(cards[index].querySelector('button')).toBeNull()
    expect(Array.from(cards, (card) => card.title)).toEqual(items.map((item) => item.title))
    await act(async () => image.click())
    expect(open).toHaveBeenCalledWith(items[index].gid, expect.any(String))
    await act(async () => cards[index].querySelector<HTMLElement>('.news-details')!.click())
    expect(open).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenLastCalledWith(items[index].gid, expect.any(String))
  } finally {
    load.mockRestore()
    open.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('首页资讯默认显示最近启动的游戏，收起时可用滚轮翻页，展开后可打开公告', async () => {
  const lastPlayed = 'Stellaris'
  installMockHost()
  writeSelectedGame(null)
  const news = await import('./api/news')
  const load = vi.spyOn(news, 'loadNews').mockImplementation(async (name) => [
    {
      gid: name,
      title: name + ' 更新',
      date: Math.floor(Date.now() / 1000) - (name === lastPlayed ? 120 : 60),
      image: null,
    },
  ])
  localStorage.setItem('meetstar.launches', JSON.stringify([{ name: lastPlayed, at: Date.now() }]))
  const open = vi.spyOn(news, 'openNews').mockResolvedValue()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    const toggle = container.querySelector<HTMLButtonElement>('.news-toggle')!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('.news-line')).toBeNull()
    expect(container.querySelector('.news-dot')).not.toBeNull()
    const first = container.querySelector('.news-summary span')!.textContent
    expect(load).toHaveBeenNthCalledWith(1, lastPlayed, expect.any(String))
    expect(first).toBe(lastPlayed + ' 更新')
    expect(container.querySelector('.news-headline strong')!.textContent).toBe(lastPlayed)
    const summary = container.querySelector('.news-summary')!
    async function wheel(deltaY: number, timeStamp: number) {
      const event = new WheelEvent('wheel', { bubbles: true, deltaY })
      Object.defineProperty(event, 'timeStamp', { value: timeStamp })
      await act(async () => {
        summary.dispatchEvent(event)
      })
    }
    await wheel(120, 100)
    const next = summary.querySelector('span')!.textContent
    expect(next).not.toBe(first)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await wheel(120, 150)
    expect(summary.querySelector('span')!.textContent).toBe(next)
    await wheel(-120, 500)
    expect(summary.querySelector('span')!.textContent).toBe(first)
    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('.news-headline')!.hasAttribute('inert')).toBe(true)
    expect(container.querySelector('.news-name')!.hasAttribute('inert')).toBe(false)
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.news-turn + .news-turn')!.click(),
    )
    const line = container.querySelector<HTMLButtonElement>('.news-line')!
    expect(line.title).not.toBe(first)
    const card = container.querySelector<HTMLElement>('.steam-news')!
    card.setPointerCapture = vi.fn()
    async function swipe(from: number, to: number) {
      await act(async () => {
        for (const [type, clientX] of [
          ['pointerdown', from],
          ['pointerup', to],
        ] as const) {
          card.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, clientX }))
        }
      })
    }
    await swipe(240, 120)
    expect(container.querySelector<HTMLButtonElement>('.news-line')!.title).not.toBe(line.title)
    await act(async () => {
      container
        .querySelector('.news-line')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    expect(open).not.toHaveBeenCalled()
    await swipe(120, 240)
    expect(container.querySelector('.news-pages [aria-current]')?.getAttribute('title')).toBe(
      container.querySelector('.news-name strong')!.textContent,
    )
    await act(async () => container.querySelector<HTMLButtonElement>('.news-line')!.click())
    expect(open).toHaveBeenCalledWith(
      container.querySelector('.news-name strong')!.textContent,
      expect.any(String),
    )
    expect(container.querySelector('.news-dot')).toBeNull()
    expect(JSON.parse(localStorage.getItem('meetstar.readNews')!)).toEqual([open.mock.calls[0][0]])
    await act(async () => toggle.click())
    expect(container.querySelector('.news-name')!.hasAttribute('inert')).toBe(true)
    expect(container.querySelector('.news-headline')!.hasAttribute('inert')).toBe(false)
    expect(container.querySelector('.news-summary span')!.textContent).toBe(line.title)
    expect(container.querySelector('.news-turn, .news-line')).toBeNull()
  } finally {
    load.mockRestore()
    open.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('资讯请求失败可重试，重试期间显示占位，成功后恢复公告', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  const news = await import('./api/news')
  const { IpcError } = await import('./api/bridge')
  const spy = vi
    .spyOn(news, 'loadNews')
    .mockRejectedValue(new IpcError('STEAM_NEWS_UNAVAILABLE', 'offline'))
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.news-status')?.textContent).toContain(
      translate(currentLocale(), 'home.newsFailed'),
    )
    let finish!: () => void
    spy.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve([{ gid: '33', title: '恢复公告', date: 1, image: null }])
      }),
    )
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.news-status button')!.click(),
    )
    expect(container.querySelector('.news-loading')).not.toBeNull()
    await act(async () => finish())
    expect(container.querySelector('.news-summary')?.textContent).toContain('恢复公告')
  } finally {
    spy.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('资讯未返回时保留占位，空列表与请求失败分别展示', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  const news = await import('./api/news')
  let finish!: (items: []) => void
  const pending = new Promise<[]>((resolve) => {
    finish = resolve
  })
  const spy = vi.spyOn(news, 'loadNews').mockReturnValue(pending)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.news-loading[aria-busy="true"] .skeleton')).not.toBeNull()
    expect(container.querySelector('.game-settings-btn')).not.toBeNull()
    expect(container.querySelector('.home-launch-key')).toBeNull()
    await act(async () => finish([]))
    expect(container.querySelector('.news-status')?.textContent).toContain(
      translate(currentLocale(), 'home.newsEmpty'),
    )
    expect(container.querySelector('.news-status button')).toBeNull()
  } finally {
    spy.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it.each([true, false])('关闭请求共用弹窗，托盘可用状态 %s', async (available) => {
  installMockHost()
  const bridge = await import('./api/bridge')
  const api = await import('./api/windowApi')
  const desktop = vi.spyOn(bridge, 'isDesktop').mockReturnValue(true)
  const setup = vi.spyOn(api, 'setupTray').mockImplementation(async () => {
    if (!available) throw new Error('tray unavailable')
  })
  let request: () => void = () => {}
  const listen = vi.spyOn(api, 'onWindowClose').mockImplementation(async (handler) => {
    request = handler
    return () => {}
  })
  const show = vi.spyOn(api, 'showWindowForClose').mockResolvedValue()
  const finish = vi.spyOn(api, 'finishClose').mockResolvedValue()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    await act(async () => request())
    const remember = document.querySelector<HTMLInputElement>('.remember-close input')!
    await act(async () => remember.click())
    await act(async () => request())
    expect(show).toHaveBeenCalledTimes(2)
    expect(document.querySelector('.remember-close input')).toBe(remember)
    expect(remember.checked).toBe(true)
    await act(async () => remember.click())
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter((dialog) =>
      dialog.textContent?.includes(translate(currentLocale(), 'settings.closeBehavior.title')),
    )
    expect(dialogs).toHaveLength(1)
    const buttons = Array.from(dialogs[0]!.querySelectorAll('button'))
    const find = (key: 'tray' | 'quit') =>
      buttons.find(
        (button) =>
          button.textContent === translate(currentLocale(), `settings.closeBehavior.${key}`),
      )
    expect(Boolean(find('tray'))).toBe(available)
    expect(dialogs[0]!.getAttribute('data-tone')).toBe('danger')
    expect(find('quit')?.classList.contains('btn-danger-outline')).toBe(true)
    await act(async () => find(available ? 'tray' : 'quit')!.click())
    expect(finish).toHaveBeenCalledExactlyOnceWith(available)
  } finally {
    await act(async () => root.unmount())
    for (const spy of [desktop, setup, listen, show, finish]) spy.mockRestore()
    container.remove()
  }
})

it.each(['grid', 'image'] as const)('离开透明档到 %s 时先绘制底色再保存宿主外观', async (kind) => {
  installMockHost()
  const bridge = await import('./api/bridge')
  const wallpaper = await import('./appearance/wallpaper')
  const desktop = vi.spyOn(bridge, 'isDesktop').mockReturnValue(true)
  const load = vi.spyOn(bridge, 'loadAppearance').mockResolvedValue({
    theme: 'light',
    material: 'acrylic',
    surface: 'transparent',
    accent: 'default',
    windowFrame: 'customShadow',
    windowRadius: 8,
    backgroundKind: 'none',
    backgroundOpacity: 50,
    showGameArtworkInTransparent: false,
    showGameArtworkInGrid: false,
    backgroundDim: 35,
    backgroundBlur: 0,
    wallpaperPath: '',
    homeArt: true,
    homeTitle: '',
    homeTagline: '',
    scanOnStart: false,
    locale: 'zh-CN',
    selectedGame: '',
    sidebarExpanded: false,
    sidebarWidth: 264,
    settingsSection: 'theme',
    logLevel: 'info',
    launches: [],
  })
  const save = vi.spyOn(bridge, 'saveAppearance').mockResolvedValue()
  const image = vi.spyOn(wallpaper, 'loadWallpaper').mockResolvedValue(new Blob(['image']))
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:wallpaper-test')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-settings')!.click())
    const frame = container.querySelector<HTMLElement>('.window')!
    expect(frame.dataset.backgroundKind).toBe('none')
    save.mockClear()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    await act(async () =>
      container.querySelector<HTMLButtonElement>(`.settings button[value="${kind}"]`)!.click(),
    )
    expect(frame.dataset.backgroundKind).toBe(kind)
    expect(save).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTime(16))
    expect(save).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTime(32))
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ backgroundKind: kind, backgroundOpacity: 50 }),
    )
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
    desktop.mockRestore()
    load.mockRestore()
    save.mockRestore()
    image.mockRestore()
    url.mockRestore()
    container.remove()
    localStorage.clear()
  }
})

it('手动扫描结束后可以再次扫描', async () => {
  installMockHost()
  const scan = vi.spyOn(await import('./api/bridge'), 'detectParadoxGames').mockResolvedValue([])
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-collection')!.click())
    const button = container.querySelector<HTMLButtonElement>('.col-scan')!
    await act(async () => button.click())
    await act(async () => button.click())
    expect(scan).toHaveBeenCalledTimes(2)
  } finally {
    scan.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it.each([0, 47, 100])('模组管理与游戏库共用透明档底色浓度 %i', async (opacity) => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  writeBackground({ kind: 'none', opacity, showGameArtworkInTransparent: true })
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.game-management-btn')!.click(),
    )
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.game-management [data-section="mods"]')!.click(),
    )
    expect(container.querySelector('.mods-current')).not.toBeNull()
    const veil = container.querySelector<HTMLElement>('.surface-veil')!
    expect(veil.style.opacity).toBe(String(opacity / 100))
    expect(container.querySelector('.backdrop')).toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-collection')!.click())
    expect(container.querySelector('.collection')).not.toBeNull()
    expect(veil.style.opacity).toBe(String(opacity / 100))
  } finally {
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('首页与游戏主页在切页和重新挂载后保留资讯展开与收起状态', async () => {
  installMockHost()
  writeSelectedGame(null)
  const load = vi
    .spyOn(await import('./api/news'), 'loadNews')
    .mockResolvedValue([
      { gid: '1', title: '更新', date: Math.floor(Date.now() / 1000), image: null },
    ])
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const click = (selector: string) =>
    act(async () => container.querySelector<HTMLButtonElement>(selector)!.click())
  const expanded = () => container.querySelector('.news-toggle')?.getAttribute('aria-expanded')
  try {
    await act(async () => root.render(<App />))
    expect(expanded()).toBe('false')
    await click('.news-toggle')
    await click('.sb-collection')
    await click('.col-card')
    expect(expanded()).toBe('true')
    expect(container.querySelector('.news-headline')?.hasAttribute('inert')).toBe(true)
    expect(container.querySelector('.news-name')?.hasAttribute('inert')).toBe(false)
    await click('.sb-settings')
    await click('.sb-home')
    expect(expanded()).toBe('true')
    await click('.news-toggle')
    await act(async () => root.render(null))
    await act(async () => root.render(<App />))
    expect(expanded()).toBe('false')
  } finally {
    load.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('使用确认和登录协议独立升级，取消登录不恢复旧会话', async () => {
  installMockHost()
  localStorage.setItem('msl.consent.launcher', 'old')
  localStorage.setItem('msl.consent.account', 'old')
  const restore = vi.spyOn(await import('./api/account'), 'restoreAccount')
  const container = document.createElement('div')
  document.body.appendChild(container)
  let root = createRoot(container)
  const click = async (selector: string) => {
    await act(async () => document.querySelector<HTMLElement>(selector)!.click())
  }
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.home')).toBeNull()
    expect(container.querySelector('.startup-skeleton')).not.toBeNull()
    expect(document.querySelector('.launcher-agreement')).not.toBeNull()
    expect(document.querySelector('.dialog-body p')).toBeNull()
    expect(localStorage.getItem('msl.consent.launcher')).toBe('old')
    await click('.dialog-foot .btn-primary')
    expect(container.querySelector('.home')).not.toBeNull()
    await click('.title-account')
    expect(container.querySelector('#login-email')).not.toBeNull()
    expect(container.querySelector<HTMLInputElement>('.account-agreement input')?.checked).toBe(
      false,
    )
    await click('.agreement-link')
    expect(container.querySelector('.eula-doc')?.textContent).toContain('1.2')
    await click('.eula-modal .icon-btn')
    expect(restore).not.toHaveBeenCalled()
    expect(localStorage.getItem('msl.consent.account')).toBe('old')
    await click('.account-agreement input')
    expect(container.querySelector<HTMLInputElement>('.account-agreement input')?.checked).toBe(
      true,
    )
    expect(localStorage.getItem('msl.consent.account')).toBe('old')
    rememberConsent('account')
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<App />))
    expect(restore).not.toHaveBeenCalled()
    rememberConsent('paradox')
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<App />))
    expect(document.querySelector('.launcher-agreement')).toBeNull()
    expect(restore).toHaveBeenCalledTimes(1)
  } finally {
    restore.mockRestore()
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it('启动记录只切换首页游戏，续玩跟随选择，点击主按钮才启动', async () => {
  installMockHost()
  writeSelectedGame(null)
  const history = ['Hearts of Iron IV', 'Stellaris'].map((name, i) => ({
    name,
    at: Date.now() - i * 1000,
  }))
  localStorage.setItem('meetstar.launches', JSON.stringify(history))
  const bridge = await import('./api/bridge')
  const launch = vi.spyOn(bridge, 'launchApp').mockResolvedValue(undefined)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const click = async (selector: string) =>
    act(async () => container.querySelector<HTMLButtonElement>(selector)!.click())
  try {
    await act(async () => root.render(<App />))
    const resume = container.querySelector('.home-resume-btn')
    expect(resume).not.toBeNull()
    await click('.recent-toggle')
    expect(container.querySelector('.home-resume-btn')).toBe(resume)
    expect(resume?.closest('[inert]')).not.toBeNull()
    await click('.recent-row:nth-child(2)')
    expect(launch).not.toHaveBeenCalled()
    expect(container.querySelector('.home-resume-btn')).toBeNull()
    expect(container.querySelector('.recent-toggle')?.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('.recent-slide:not([inert]) strong')?.textContent).toBe(
      'Stellaris',
    )
    await click('.recent-slide:not([inert]) button')
    expect(launch).toHaveBeenCalledWith('Stellaris', undefined, false, undefined)
  } finally {
    await act(async () => root.unmount())
    launch.mockRestore()
    container.remove()
    localStorage.clear()
  }
})

it.each([null, 'Hearts of Iron IV'])(
  '续玩使用当前记录的修订，失效后保留普通启动 (%s)',
  async (selected) => {
    installMockHost()
    writeSelectedGame(selected)
    localStorage.setItem(
      'meetstar.launches',
      JSON.stringify([{ name: 'Hearts of Iron IV', at: Date.now() }]),
    )
    const bridge = await import('./api/bridge')
    const saves = await import('./api/gameSaves')
    const target = vi.spyOn(saves, 'gameResumeTarget')
    const launch = vi.spyOn(bridge, 'launchApp').mockRejectedValue(new Error('SAVE_CHANGED'))
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const resume = () => container.querySelector<HTMLButtonElement>('.home-resume-btn')
    try {
      await act(async () => root.render(<App />))
      expect(resume()?.title).toBe('campaign.hoi4')
      target.mockResolvedValueOnce({
        name: 'next.hoi4',
        title: ' ',
        revision: 'next',
        modifiedAt: 1,
      })
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
      })
      expect(resume()?.textContent).toContain('next.hoi4')
      target.mockResolvedValue(null)
      await act(async () => resume()!.click())
      expect(launch).toHaveBeenCalledWith('Hearts of Iron IV', undefined, false, {
        name: 'next.hoi4',
        revision: 'next',
      })
      expect(resume()).toBeNull()
      expect(container.querySelector('.home-save-row')).toBeNull()
      if (selected)
        expect(container.querySelector('.home-mods-actions .game-management-btn')).not.toBeNull()
      expect(container.querySelector<HTMLButtonElement>('.home-launch-btn')?.disabled).toBe(false)
    } finally {
      await act(async () => root.unmount())
      launch.mockRestore()
      target.mockRestore()
      container.remove()
      localStorage.clear()
    }
  },
)

it('游戏管理初始显示信息，从 DLC 切换到不支持的游戏回到游戏信息', async () => {
  localStorage.setItem('meetstar.launches', JSON.stringify([{ name: 'Crusader Kings III', at: 1 }]))
  installMockHost()
  writeSelectedGame('Stellaris')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => root.render(<App />))
    expect(container.querySelector('.home-save-row')).toBeNull()
    expect(container.querySelector('.home-mods-actions .game-management-btn')).not.toBeNull()
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.game-management-btn')!.click(),
    )
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelector('[data-section="info"]')?.getAttribute('aria-current')).toBe(
      'page',
    )
    expect(container.querySelector('.game-info-path')).not.toBeNull()
    expect(container.querySelector('.history-empty')).not.toBeNull()
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-section="saves"]')!.click(),
    )
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelector('.game-saves')).not.toBeNull()
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-section="dlc"]')!.click(),
    )
    await act(() => vi.dynamicImportSettled())
    expect(container.querySelector('.options-panel')).not.toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.sb-recent-game')!.click())
    expect(container.querySelector('[data-section="info"]')?.getAttribute('aria-current')).toBe(
      'page',
    )
    expect(container.querySelector('.game-info-path')?.textContent).toContain('ck3.exe')
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.preferences-heading button')!.click(),
    )
    expect(container.querySelector('.game-management-btn')).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    localStorage.clear()
  }
})

it.each(['offline', 'unknown', 'online'] as const)(
  '页面切换复用运行状态，状态 %s',
  async (status) => {
    installMockHost()
    const desktop = vi.spyOn(await import('./api/bridge'), 'isDesktop').mockReturnValue(true)
    const check = vi.spyOn(await import('./api/runtime'), 'runtimeSnapshot').mockResolvedValue({
      revision: 1,
      runningApps: [],
      steam: status === 'online' ? 'running' : status === 'offline' ? 'stopped' : 'unknown',
      notice: status === 'offline' ? { id: 1, kind: 'offline', tone: 'warning' } : null,
    })
    const toast = vi.spyOn(await import('./components/ui/toast'), 'notify')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(<App />))
      await act(async () => container.querySelector<HTMLButtonElement>('.sb-settings')!.click())
      await act(async () => container.querySelector<HTMLButtonElement>('.sb-home')!.click())
      expect(check).toHaveBeenCalledTimes(1)
      if (status === 'offline') {
        expect(toast).toHaveBeenCalledWith(
          translate(currentLocale(), 'sessions.offline'),
          expect.objectContaining({ tone: 'warning' }),
        )
      }
      for (const key of ['offline', 'unknown']) {
        expect(
          toast.mock.calls.some(
            ([message]) => message === translate(currentLocale(), 'sessions.' + key),
          ),
        ).toBe(status === 'offline' && key === 'offline')
      }
    } finally {
      await act(async () => root.unmount())
      desktop.mockRestore()
      check.mockRestore()
      toast.mockRestore()
      container.remove()
      localStorage.clear()
    }
  },
)

it('平台协议缺失时阻止提交，重试后需分别同意两份协议', async () => {
  installMockHost()
  localStorage.removeItem('msl.consent.account')
  localStorage.removeItem('msl.consent.paradox')
  const api = await import('./api/account')
  const info = { title: 'Test', body: 'Sample terms', version: null, url: null }
  const terms = vi
    .spyOn(api, 'getEula')
    .mockResolvedValueOnce({ ...info, body: ' ' })
    .mockResolvedValue(info)
  const signIn = vi.spyOn(api, 'signIn').mockRejectedValue(new Error('offline'))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const click = async (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const input = async (selector: string, value: string) =>
    act(async () => {
      const el = host.querySelector<HTMLInputElement>(selector)!
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
  try {
    await act(async () => root.render(<App />))
    await click('.title-account')
    await input('#login-email', 'example@example.test')
    await input('#login-password', 'sample')
    const submit = () => host.querySelector<HTMLButtonElement>('.credentials .btn-primary')!
    const platform = () => host.querySelector<HTMLInputElement>('.platform-agreement input')!
    await click('.account-agreement input')
    expect(platform().disabled).toBe(true)
    expect(submit().disabled).toBe(true)
    await click('.platform-agreement .agreement-link')
    expect(terms).toHaveBeenCalledTimes(2)
    expect(host.querySelector('.eula-doc')?.textContent).toContain('Sample terms')
    await click('.eula-modal .icon-btn')
    expect(platform().checked).toBe(false)
    await act(async () => {
      host
        .querySelector('#login-password')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(signIn).not.toHaveBeenCalled()
    await click('.platform-agreement input')
    expect(submit().disabled).toBe(false)
    expect(localStorage.getItem('msl.consent.paradox')).toBeNull()
    await click('.credentials .btn-primary')
    expect(signIn).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('msl.consent.paradox')).toBe('1.0')
    host.querySelector<HTMLElement>('#account-drawer')!.scrollTo = vi.fn()
    await click('.auth-switch button')
    expect(host.querySelectorAll('.account-agreement input')).toHaveLength(2)
  } finally {
    terms.mockRestore()
    signIn.mockRestore()
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
  }
})

it('平台只返回链接时可在弹窗重试官网原文，外链与阅读均不代替勾选', async () => {
  installMockHost()
  const api = await import('./api/account')
  const info = { title: null, body: 'https://example.test', version: null, url: null }
  const terms = vi.spyOn(api, 'getEula').mockResolvedValue(info)
  const original = vi
    .spyOn(api, 'readParadoxAgreement')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ...info, body: 'Original text' })
  const browser = vi.spyOn(api, 'openParadoxAgreement').mockRejectedValue(new Error('offline'))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const click = async (selector: string) =>
    act(async () => host.querySelector<HTMLElement>(selector)!.click())
  const check = () => host.querySelector<HTMLInputElement>('.platform-agreement input')!
  try {
    await act(async () => root.render(<App />))
    await click('.title-account')
    await click('.platform-agreement .browser-link')
    expect(browser).toHaveBeenCalledOnce()
    expect(check().disabled).toBe(true)
    await click('.platform-agreement .agreement-link')
    await click('.agreement-actions .btn-primary')
    expect(host.querySelector('.eula-modal [role=alert]')).toBeTruthy()
    expect(check().disabled).toBe(true)
    await click('.agreement-actions .btn-primary')
    expect(host.querySelector('.eula-original')?.textContent).toBe('Original text')
    await click('.eula-modal .icon-btn')
    expect(check().disabled).toBe(false)
    expect(check().checked).toBe(false)
  } finally {
    terms.mockRestore()
    original.mockRestore()
    browser.mockRestore()
    await act(async () => root.unmount())
    host.remove()
    localStorage.clear()
  }
})

it('启动检查合并连续点击，取消保留当前页，明确继续才提交启动', async () => {
  installMockHost()
  writeSelectedGame('Hearts of Iron IV')
  const bridge = await import('./api/bridge')
  const health = vi
    .spyOn(bridge, 'launchHealth')
    .mockResolvedValue({ unavailable: ['mod/missing.mod'], unchecked: false })
  const launch = vi.spyOn(bridge, 'launchApp').mockRejectedValue(new Error('APP_ALREADY_RUNNING'))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const start = () => host.querySelector<HTMLButtonElement>('.home-launch-btn')!
  const dialog = () =>
    document.querySelector<HTMLElement>(
      '.dialog[aria-label="' + translate(currentLocale(), 'launchHealth.title') + '"]',
    )!
  try {
    await act(async () => root.render(<App />))
    await act(async () => {
      start().click()
      start().click()
    })
    expect(health).toHaveBeenCalledTimes(1)
    expect(dialog().textContent).toContain('mod/missing.mod')
    await act(async () =>
      dialog().querySelector<HTMLButtonElement>('[data-dialog-cancel]')!.click(),
    )
    expect(launch).not.toHaveBeenCalled()
    expect(start().disabled).toBe(false)
    health.mockResolvedValueOnce({ unavailable: [], unchecked: true })
    await act(async () => start().click())
    expect(dialog().textContent).not.toContain('mod/missing.mod')
    await act(async () => dialog().querySelector<HTMLButtonElement>('.btn-primary')!.click())
    expect(launch).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => root.unmount())
    health.mockRestore()
    launch.mockRestore()
    host.remove()
    localStorage.clear()
  }
})
