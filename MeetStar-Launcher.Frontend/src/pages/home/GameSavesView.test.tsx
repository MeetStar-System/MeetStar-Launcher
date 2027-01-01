import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { notify } from '../../components/ui/toast'
import { batchSaves, gameSaves } from '../../api/gameSaves'
import { LocaleProvider } from '../../i18n/react'
import GameSavesView from './GameSavesView'

vi.mock('../../api/gameSaves', () => ({ gameSaves: vi.fn(), batchSaves: vi.fn() }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))

it('copies a Cities cloud save using its cached revision', async () => {
  const user = userEvent.setup()
  const cloudSave = { name: 'Riverfront.crp', revision: 'cloud-1', bytes: 1024, modifiedAt: 0 }
  const library = {
    directory: 'Cities_Skylines/Saves',
    isCustom: false,
    files: [{ name: 'Harbor.crp', revision: '1', bytes: 1024, modifiedAt: 0 }],
    backups: [],
    cloud: [cloudSave],
    cloudStatus: 'ready' as const,
  }
  vi.mocked(gameSaves).mockResolvedValue(library)
  const view = render(
    <LocaleProvider>
      <GameSavesView name="Cities: Skylines" running={false} onBack={() => {}} />
    </LocaleProvider>,
  )
  try {
    await screen.findByRole('button', { name: /Harbor/ })
    await user.click(view.container.querySelector('[value="cloud"]')!)
    const cloudRow = (await screen.findByRole('button', { name: /Riverfront/ })).closest('li')!
    await user.click(within(cloudRow).getByRole('button', { name: /^(Copy to local|复制到本地)$/ }))
    expect(gameSaves).toHaveBeenCalledWith('Cities: Skylines', {
      kind: 'copyCloud',
      file: cloudSave.name,
      revision: cloudSave.revision,
    })
  } finally {
    view.unmount()
    vi.mocked(notify).mockClear()
  }
})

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
  const onLaunch = vi.fn()
  const onResume = vi.fn()
  const render = async (running: boolean) =>
    act(async () => {
      root.render(
        <LocaleProvider>
          <GameSavesView
            name="HOI4"
            running={running}
            resume={{ ...first, title: 'Campaign' }}
            onLaunch={onLaunch}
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
    // 重构后行内操作：每行有导出/备份（或恢复/复制云存档）与删除两个以上带名的图标钮
    expect(
      host.querySelectorAll('.save-row-actions button[aria-label]').length,
    ).toBeGreaterThanOrEqual(2)
    expect(host.querySelector('.saves-query [data-filter="all"]')).not.toBeNull()
    await click('.saves-actions .icon-action')
    expect(notify).toHaveBeenCalledWith(expect.any(String), { tone: 'success' })
    vi.mocked(gameSaves).mockRejectedValueOnce(new Error('read failure'))
    await click('.saves-actions .icon-action')
    expect(notify).toHaveBeenLastCalledWith(expect.any(String), { tone: 'error' })
    await act(async () =>
      host.querySelectorAll<HTMLButtonElement>('.saves-actions .icon-action')[1].click(),
    )
    expect(gameSaves).toHaveBeenCalledWith('HOI4', { kind: 'open' })
    await click('.saves-launch')
    expect(onLaunch).toHaveBeenCalledOnce()
    expect(host.querySelectorAll('.save-row-actions .icon-action.save-continue')).toHaveLength(1)
    await click('.save-continue')
    expect(onResume).toHaveBeenCalledWith(expect.objectContaining({ revision: first.revision }))
    expect(host.querySelector('.saves-drawer.open')).toBeNull()
    onResume.mockClear()
    const rowButton = (index: number) =>
      host.querySelector<HTMLButtonElement>(`ul li:nth-child(${index}) .saves-entry`)!
    expect(rowButton(1).querySelector('strong')?.textContent?.startsWith('Campaign')).toBe(true)
    await click('ul li:nth-child(1) .saves-entry')
    await click('.saves-drawer .saves-detail > .btn')
    expect(onResume).toHaveBeenCalledWith(
      expect.objectContaining({ name: first.name, revision: first.revision }),
    )
    await click('.saves-drawer .save-heading button')
    expect(host.querySelector('.saves-drawer.open')).toBeNull()
    await click('li:nth-child(2) .saves-entry')
    expect(rowButton(2).textContent).toContain('GER')
    expect(host.querySelector('.save-facts')?.textContent).toContain('GER')
    expect(host.querySelector('.save-facts')?.textContent).toContain(second.name)
    expect(host.querySelector('.save-stats')?.textContent).toContain('100')
    // 非 campaign 存档的侧栏不出现继续游戏钮
    expect(host.querySelector('.saves-drawer .saves-filter button')?.textContent).not.toContain(
      'Resume',
    )
    // 行尾操作：导出是第 2 个图标钮（rename 只在 local 有，且插在最前）
    await click('li:nth-child(2) .save-row-actions .icon-action:nth-of-type(2)')
    expect(gameSaves).toHaveBeenCalledWith('HOI4', {
      kind: 'export',
      backup: false,
      cloud: false,
      file: second.name,
      revision: '2',
    })
    await click('li:nth-child(2) .save-row-actions .icon-action:nth-of-type(3)')
    expect(gameSaves).toHaveBeenCalledWith('HOI4', {
      kind: 'backup',
      file: second.name,
      revision: '2',
    })
    await click('.saves-toolbar [value="backups"]')
    await render(true)
    expect(button('.saves-launch').disabled).toBe(true)
    // 备份页签回收钮不受运行态禁用（disabled = busy || (running && !showBackups)）；
    // 改验 local 页签的删除钮在运行中禁用
    await click('.saves-toolbar [value="local"]')
    const del = host.querySelector<HTMLButtonElement>(
      'ul li:nth-child(1) .save-row-actions .icon-action.danger',
    )
    expect(del?.disabled).toBe(true)
    await render(false)
    await click('.saves-toolbar [value="backups"]')
    await click('li:nth-child(1) .save-row-actions .icon-action:nth-of-type(2)')
    expect(gameSaves).toHaveBeenCalledWith('HOI4', {
      kind: 'restore',
      file: second.name,
      revision: '3',
    })
    await click('.saves-toolbar [value="local"]')
    await click('.saves-actions button[aria-pressed]')
    await click('.floating-action-summary button')
    vi.mocked(batchSaves).mockResolvedValue({
      succeeded: 1,
      failures: [{ file: second.name, code: 'SAVE_IO' }],
    })
    await click('.floating-action-buttons button:first-child')
    expect(batchSaves).toHaveBeenCalledWith('HOI4', 'backup', [first, second])
    expect(host.querySelectorAll('li input:checked')).toHaveLength(1)
    await click('.floating-action-buttons button:first-child')
    expect(batchSaves).toHaveBeenLastCalledWith('HOI4', 'backup', [second])
    await click('.saves-toolbar [value="backups"]')
    expect(host.querySelectorAll('li input:checked')).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    vi.unstubAllGlobals()
  }
})
