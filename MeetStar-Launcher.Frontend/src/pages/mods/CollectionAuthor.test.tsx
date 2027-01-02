import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { invokeCommand } from '../../api/ipc'
import CollectionAuthor from './CollectionAuthor'

vi.mock('../../api/ipc', () => ({ invokeCommand: vi.fn() }))
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))
vi.mock('../../motion', () => ({
  useLayoutMotion: vi.fn(),
  useLoadingBar: vi.fn(),
  useForceMountPresence: () => [true, vi.fn()],
  playButtonRipple: vi.fn(),
}))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

it('制作副本可变更默认预设和排序，先保存再按宿主修订导出', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const info = {
    id: 'demo',
    name: 'Demo',
    version: '1.0.0',
    author: '',
    description: '',
    defaultPackId: 'a',
  }
  const project = {
    offline: false,
    bundle: {
      gameId: 'hoi4',
      formatVersion: 1,
      info,
      packs: [{ id: 'a', name: 'Base', mods: ['steam:1', 'steam:2'], locks: null }],
    },
  }
  const ipc = vi.mocked(invokeCommand)
  ipc
    .mockResolvedValueOnce({ gameId: 'hoi4', projects: [], damaged: 0 })
    .mockResolvedValueOnce({ project, revision: null })
    .mockResolvedValueOnce({ gameId: 'hoi4', version: null })
    .mockResolvedValueOnce({ items: [] })
  const click = async (key: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll('button')).find(
        (b) => b.textContent === key || b.getAttribute('aria-label') === key,
      )
      expect(button?.disabled).toBe(false)
      button!.click()
    })
  try {
    await act(async () =>
      root.render(
        <CollectionAuthor
          game="game"
          locked={false}
          seed="demo"
          back={vi.fn()}
          sources={[]}
          available={
            new Map([
              ['steam:1', 'One'],
              ['steam:2', 'Two'],
            ])
          }
          perform={(fn) => fn()}
        />,
      ),
    )
    await click('author.presets')
    await click('author.duplicate')
    await click('author.makeDefault')
    await click('author.up · Two')
    await click('author.publish')
    ipc
      .mockImplementationOnce(async (_, params) => ({
        project: (params as { request: { operation: { project: unknown } } }).request.operation
          .project,
        revision: 'saved',
      }))
      .mockResolvedValueOnce(true)
    await click('author.saveExport')
    expect(ipc).toHaveBeenLastCalledWith('collections', {
      game: 'game',
      request: { action: 'author', operation: { action: 'export', id: 'demo', revision: 'saved' } },
    })
    const saved = ipc.mock.calls.at(-2)?.[1] as {
      request: { operation: { project: typeof project } }
    }
    const b = saved.request.operation.project.bundle
    expect(b.packs[0]).toEqual(project.bundle.packs[0])
    expect(b.info.defaultPackId).toBe(b.packs[1].id)
    expect(b.packs[1].id).not.toBe('a')
    expect(b.packs[1].mods).toEqual(['steam:2', 'steam:1'])
  } finally {
    await act(async () => root.unmount())
  }
})
