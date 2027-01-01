import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { LocaleProvider } from '../../i18n/react'
import { currentLocale, translate } from '../../i18n'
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
    const summary = container.querySelectorAll('.history-summary:not(.game-info) dd')
    expect(summary[0].textContent).toBe(playTime(122000, t))
    expect(summary[1].textContent).toBe(
      new Intl.DateTimeFormat(currentLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(
        base.endedAt,
      ),
    )
    expect(summary[2].textContent).toBe('2')
  } finally {
    await act(async () => root.unmount())
    read.mockRestore()
    vi.unstubAllGlobals()
  }
})
