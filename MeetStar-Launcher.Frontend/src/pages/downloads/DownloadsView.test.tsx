import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import DownloadsView from './DownloadsView'
import { installModTask, listModTasks } from '../../api/mods'
import { list, pause } from '../../api/downloader'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../api/mods', () => ({
  addModTask: vi.fn(),
  forgetModTask: vi.fn(),
  installModTask: vi.fn(),
  retryModTask: vi.fn(),
  listModTasks: vi.fn(),
  openModPage: vi.fn(),
}))
vi.mock('../../api/downloader', () => ({
  list: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  cancel: vi.fn(),
  remove: vi.fn(),
}))

it('首次拉取未结束时显示骨架占位，数据到位后切换为真实列表', async () => {
  let resolveTasks: (value: Awaited<ReturnType<typeof listModTasks>>) => void = () => {}
  const resolveListChain: ((value: Awaited<ReturnType<typeof list>>) => void)[] = []
  // 首轮保持 pending；refresh 在首个 await 落定前不会发起第二个请求，
  // 所以分两步放行：先 tasks，再等 list 调用出现后放行
  vi.mocked(listModTasks).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveTasks = resolve
      }),
  )
  vi.mocked(list).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveListChain.push(resolve)
      }),
  )
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<DownloadsView games={['HOI4']} errorMessage={String} />))
    expect(host.querySelector('.downloads-list[aria-busy="true"] .skeleton')).not.toBeNull()
    expect(host.textContent).not.toContain('downloads.empty')
    await act(async () => {
      resolveTasks([])
    })
    await act(async () => {
      for (const resolve of resolveListChain) resolve([])
    })
    await act(async () => {})
    expect(host.textContent).toContain('downloads.empty')
    expect(host.querySelector('.downloads-list[aria-busy="true"] .skeleton')).toBeNull()
  } finally {
    vi.mocked(listModTasks).mockReset()
    vi.mocked(list).mockReset()
    await act(async () => root.unmount())
    host.remove()
  }
})

it('首次拉取失败时骨架退场，由错误提示接管画面', async () => {
  const failure = new Error('mods_tasks unavailable')
  vi.mocked(listModTasks).mockRejectedValue(failure)
  vi.mocked(list).mockRejectedValue(failure)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<DownloadsView games={['HOI4']} errorMessage={String} />))
    await act(async () => {})
    await act(async () => {})
    expect(host.querySelector('.downloads-list[aria-busy="true"] .skeleton')).toBeNull()
    expect(host.textContent).toContain('mods_tasks unavailable')
  } finally {
    vi.mocked(listModTasks).mockReset()
    vi.mocked(list).mockReset()
    await act(async () => root.unmount())
    host.remove()
  }
})

it('分别显示真实下载进度、等待安装与外部平台状态', async () => {
  vi.mocked(listModTasks).mockResolvedValue([
    {
      id: 'ready',
      game: 'HOI4',
      source: 'direct',
      itemId: '',
      localName: 'Example',
      installedId: null,
      error: null,
      hasArchive: true,
    },
    {
      id: 'external',
      game: 'HOI4',
      source: 'steam',
      itemId: '123',
      localName: null,
      installedId: null,
      error: null,
      hasArchive: false,
    },
  ])
  vi.mocked(list).mockResolvedValue([
    {
      taskId: 'transfer',
      url: 'https://example.invalid/mod.zip',
      targetPath: 'mod.zip',
      state: 'running',
      downloadedBytes: 50,
      totalBytes: 100,
      speedBps: 10,
      percent: 50,
      code: null,
      message: null,
    },
  ])
  vi.mocked(installModTask).mockResolvedValue('local:msl_local_Example.mod')
  vi.mocked(pause).mockResolvedValue(undefined)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const button = (key: string) =>
    [...host.querySelectorAll('button')].find((item) => item.textContent === key)!
  try {
    await act(async () => root.render(<DownloadsView games={['HOI4']} errorMessage={String} />))
    expect(host.textContent).toContain('downloads.state.external')
    expect(host.textContent).toContain('downloads.state.ready')
    expect(host.querySelector('progress')?.value).toBe(50)
    await act(async () => button('downloads.install').click())
    expect(installModTask).toHaveBeenCalledWith('ready')
    await act(async () => button('downloads.pause').click())
    expect(pause).toHaveBeenCalledWith({ taskId: 'transfer' })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})
