import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { notify } from '../../components/ui/toast'
import { batchSaves, gameSaves } from '../../api/gameSaves'
import { LocaleProvider } from '../../i18n/react'
import GameSavesView from './GameSavesView'

vi.mock('../../api/gameSaves', () => ({ gameSaves: vi.fn(), batchSaves: vi.fn() }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))

it('uses the visible file revision for backup and restore and respects a running game', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const first = { name: 'one.hoi4', revision: '1', bytes: 100, modifiedAt: 0 }
  const second = { ...first, name: 'two.hoi4', revision: '2', country: 'GER' }
  vi.mocked(gameSaves).mockResolvedValue({
    directory: 'games',
    isCustom: false,
    files: [first, second],
    backups: [{ ...second, revision: '3' }],
  })
  const onResume = vi.fn()
  const render = async (running: boolean) =>
    act(async () => {
      root.render(
        <LocaleProvider>
          <GameSavesView
            name="HOI4"
            running={running}
            resume={{ ...first, title: 'Campaign' }}
            onResume={onResume}
            onBack={() => {}}
          />
        </LocaleProvider>,
      )
    })
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!
  const click = async (selector: string) => act(async () => button(selector).click())
  try {
    await render(false)
    expect(notify).not.toHaveBeenCalled()
    expect(host.querySelectorAll('.save-file-actions button[aria-label]')).toHaveLength(3)
    expect(host.querySelector('.saves-query [data-filter="all"]')).not.toBeNull()
    await click('.saves-actions .icon-action')
    expect(notify).toHaveBeenCalledWith(expect.any(String), { tone: 'success' })
    vi.mocked(gameSaves).mockRejectedValueOnce(new Error('read failure'))
    await click('.saves-actions .icon-action')
    expect(notify).toHaveBeenLastCalledWith(expect.any(String), { tone: 'error' })
    expect(host.querySelector('article strong')?.textContent).toBe('Campaign')
    await click('article > button')
    expect(onResume).toHaveBeenCalledWith(
      expect.objectContaining({ name: first.name, revision: first.revision }),
    )
    await click('li:nth-child(2) button')
    expect(host.querySelector('article')?.textContent).toContain('GER')
    expect(button('article > button')).toBeNull()
    await click('article > .saves-filter:last-child button:last-child')
    expect(gameSaves).toHaveBeenCalledWith('HOI4', {
      kind: 'backup',
      file: second.name,
      revision: '2',
    })
    await click('.saves-toolbar [value="backups"]')
    await render(true)
    expect(button('article > .saves-filter:last-child button:last-child').disabled).toBe(true)
    await render(false)
    await click('article > .saves-filter:last-child button:last-child')
    expect(gameSaves).toHaveBeenCalledWith('HOI4', {
      kind: 'restore',
      file: second.name,
      revision: '3',
    })
    await click('.saves-toolbar [value="local"]')
    await click('.saves-actions button[aria-pressed]')
    await click('.save-heading button')
    vi.mocked(batchSaves).mockResolvedValue({
      succeeded: 1,
      failures: [{ file: second.name, code: 'SAVE_IO' }],
    })
    await click('article .saves-filter button:first-child')
    expect(batchSaves).toHaveBeenCalledWith('HOI4', 'backup', [first, second])
    expect(host.querySelectorAll('li input:checked')).toHaveLength(1)
    await click('article .saves-filter button:first-child')
    expect(batchSaves).toHaveBeenLastCalledWith('HOI4', 'backup', [second])
    await click('.saves-toolbar [value="backups"]')
    expect(host.querySelectorAll('li input:checked')).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
