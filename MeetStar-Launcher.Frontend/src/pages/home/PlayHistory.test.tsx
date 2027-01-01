import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { LocaleProvider } from '../../i18n/react'
import { currentLocale, translate } from '../../i18n'
import * as modsApi from '../../api/mods'
import * as api from '../../api/sessions'
import PlayHistory, { playTime } from './PlayHistory'

it('读取失败可重试，区分中断、成就和累计时长', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const read = vi.spyOn(api, 'gameSessions').mockRejectedValueOnce(new Error('read'))
  const base = {
    name: 'test',
    startedAt: 10000,
    durationMs: 61000,
    endedAt: 71000,
    running: false,
    exitCode: 0,
    sync: 'synced' as const,
    achievements: [{ title: 'Test award', id: 'a', unlockedAt: 20000 }],
  }
  read.mockResolvedValueOnce([
    base,
    { ...base, startedAt: 100000, endedAt: null, exitCode: null, achievements: [] },
  ])
  const t = (key: string) => translate(currentLocale(), key)
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <PlayHistory name="test" executablePath="example.exe" version="v1" onBack={() => {}} />
        </LocaleProvider>,
      ),
    )
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
    expect(container.querySelector('.history-empty')).toBeNull()
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click(),
    )
    expect(container.textContent).toContain('Test award')
    expect(container.textContent).toContain(t('sessions.interrupted'))
    const summary = container.querySelectorAll('.game-metrics dd')
    expect(summary[0].textContent).toBe(playTime(122000, t))
    const records = container.querySelector('details')!
    const toggle = records.querySelector('summary')!
    expect(records.open).toBe(false)
    await act(async () => toggle.click())
    expect(records.open).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(records.querySelector('[inert]')).not.toBeNull()
    await act(async () => toggle.click())
    expect(records.open).toBe(true)
    expect(records.querySelector('[inert]')).toBeNull()
    expect(container.querySelector('.history-summary dd')?.textContent).toBe(
      new Intl.DateTimeFormat(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
        base.endedAt,
      ),
    )
    expect(summary[1].textContent).toBe('2')
  } finally {
    await act(async () => root.unmount())
    read.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('回到窗口时按配置版本刷新启用模组数', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const state = {
    configured: true,
    revision: 'first',
    mods: [],
    entries: [],
    warnings: [],
    packs: [],
    subscriptions: null,
  }
  const read = vi
    .spyOn(modsApi, 'readActiveMods')
    .mockResolvedValueOnce(state)
    .mockResolvedValueOnce({
      ...state,
      revision: 'next',
      entries: [{ reference: 'example', id: null, name: null, available: true }],
    })
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <PlayHistory
            name="test"
            steamAppId={1}
            executablePath="example.exe"
            version="v1"
            onBack={() => {}}
          />
        </LocaleProvider>,
      ),
    )
    expect(container.querySelectorAll('.game-metrics dd')[2].textContent).toBe('0')
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(read).toHaveBeenLastCalledWith('test', 'first')
    expect(container.querySelectorAll('.game-metrics dd')[2].textContent).toBe('1')
  } finally {
    await act(async () => root.unmount())
    read.mockRestore()
    vi.unstubAllGlobals()
  }
})
