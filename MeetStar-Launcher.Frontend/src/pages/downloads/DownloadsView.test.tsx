import * as downloads from '../../api/downloader'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { notify } from '../../components/ui/toast'
import DownloadsView from './DownloadsView'
import { installModTask, listModTasks } from '../../api/mods'
import { list, pause, type TaskSnapshot } from '../../api/downloader'
import type { ModTask } from '../../api/mods'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../../i18n/react', () => ({ useLocale: () => ({ t: (key: string) => key }) }))
vi.mock('../../components/ui/toast', () => ({ notify: vi.fn() }))
vi.mock('../../api/mods', () => ({
  workshopTasks: vi.fn(async () => []),
  forgetModTask: vi.fn(),
  installModTask: vi.fn(),
  retryModTask: vi.fn(),
  listModTasks: vi.fn(),
  openModPage: vi.fn(),
}))
vi.mock('../../api/downloader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/downloader')>()),
  list: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  cancel: vi.fn(),
  remove: vi.fn(),
}))

it('首次拉取未结束时显示骨架占位，数据到位后切换为真实列表', async () => {
  let resolveTasks: (value: Awaited<ReturnType<typeof listModTasks>>) => void = () => {}
  const resolveListChain: ((value: Awaited<ReturnType<typeof list>>) => void)[] = []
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
    await act(async () => root.render(<DownloadsView errorMessage={String} />))
    expect(host.querySelector('.task-list[aria-busy="true"] .skeleton')).not.toBeNull()
    expect(host.textContent).not.toContain('downloads.empty')
    await act(async () => {
      resolveTasks([])
    })
    await act(async () => {
      for (const resolve of resolveListChain) resolve([])
    })
    await act(async () => {})
    expect(host.textContent).toContain('downloads.empty')
    expect(host.querySelector('.task-list[aria-busy="true"] .skeleton')).toBeNull()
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
    await act(async () => root.render(<DownloadsView errorMessage={String} />))
    await act(async () => {})
    await act(async () => {})
    expect(host.querySelector('.task-list[aria-busy="true"] .skeleton')).toBeNull()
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
    [...host.querySelectorAll('button')].find(
      (item) => item.textContent === key || item.getAttribute('aria-label') === key,
    )!
  try {
    await act(async () => root.render(<DownloadsView errorMessage={String} />))
    expect(host.textContent).toContain('downloads.state.external')
    expect(host.textContent).toContain('downloads.state.ready')
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50')
    await act(async () => button('downloads.install').click())
    expect(installModTask).toHaveBeenCalledWith('ready')
    await act(async () => button('downloads.pause').click())
    expect(pause).toHaveBeenCalledWith({ taskId: 'transfer' })
  } finally {
    await act(async () => root.unmount())
    host.remove()
  }
})

it('合并传输和模组状态，暂停后将任务从进行中移入待处理', async () => {
  const mod: ModTask = {
    id: 'direct',
    game: 'Hearts of Iron IV',
    source: 'direct',
    itemId: '',
    localName: '进行中的模组',
    installedId: null,
    error: null,
    hasArchive: false,
  }
  const transfer: TaskSnapshot = {
    taskId: mod.id,
    url: 'https://example.com/archive.zip',
    targetPath: '/downloads/archive.zip',
    state: 'running',
    downloadedBytes: 1024,
    totalBytes: 4096,
    speedBps: 1024,
    percent: 25,
    code: null,
    message: null,
  }
  const external: ModTask = {
    ...mod,
    id: 'external',
    source: 'steam',
    itemId: '1',
    localName: '平台模组',
  }
  const installed: ModTask = {
    ...mod,
    id: 'installed',
    localName: '已装模组',
    installedId: 'installed',
  }
  vi.mocked(listModTasks).mockResolvedValue([mod, external, installed])
  vi.mocked(list).mockImplementation(async () => [{ ...transfer }])
  vi.mocked(pause).mockImplementation(async () => {
    transfer.state = 'paused'
  })

  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => root.render(<DownloadsView errorMessage={String} />))
    const groups = () => [...container.querySelectorAll('.task-section')]
    expect(groups().map((group) => group.querySelector('h3')?.textContent)).toEqual([
      mod.localName,
      external.localName,
      installed.localName,
    ])
    expect(container.querySelectorAll('.task-section article')).toHaveLength(3)
    expect(groups()[0].querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
      '25',
    )
    expect(groups()[1].querySelector('[role="progressbar"]')).toBeNull()

    const taskKey = groups()[0].querySelector('article')?.dataset.layoutKey
    expect(taskKey).toBe(mod.id)
    const pause = groups()[0].querySelector<HTMLButtonElement>('.task-actions button')!
    await act(async () => pause.click())
    expect(groups()).toHaveLength(2)
    expect(groups()[0].querySelector('article')?.dataset.layoutKey).toBe(taskKey)
    expect(groups()[0].querySelector('[data-state="paused"]')).not.toBeNull()
    expect(groups()[0].querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
      '25',
    )

    mod.installedId = 'local:direct.mod'
    transfer.state = 'completed'
    await act(async () =>
      container.querySelector<HTMLButtonElement>('.task-center-heading button')!.click(),
    )
    const archived = groups()[1].querySelector('article')
    expect(archived?.dataset.layoutKey).toBe(taskKey)
    expect(archived?.querySelector('[role="progressbar"]')).toBeNull()
    expect(archived?.querySelector('[data-state="installed"]')).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.mocked(listModTasks).mockReset()
    vi.mocked(list).mockReset()
    vi.mocked(pause).mockReset()
    container.remove()
  }
})

it('手动刷新两份任务列表都成功才提示，初始读取和部分失败不报成功', async () => {
  vi.mocked(notify).mockClear()
  vi.mocked(listModTasks).mockResolvedValue([])
  vi.mocked(list).mockResolvedValue([])
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<DownloadsView errorMessage={String} />))
    const button = container.querySelector<HTMLButtonElement>('.task-center-heading button')!
    expect(notify).not.toHaveBeenCalled()
    vi.mocked(list).mockRejectedValueOnce(new Error('offline'))
    await act(async () => button.click())
    expect(notify).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('offline')
    await act(async () => button.click())
    expect(notify).toHaveBeenCalledExactlyOnceWith('toast.tasksRefreshed')
  } finally {
    await act(async () => root.unmount())
    vi.mocked(listModTasks).mockReset()
    vi.mocked(list).mockReset()
  }
})

it('空闲不轮询，批量进度不拉取列表，完成后忽略迟到的进度并释放监听', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  const events = new Map<string, (event: unknown) => void>()
  const subscribe = vi
    .spyOn(downloads, 'onDownloaderEvent')
    .mockImplementation(async (topic, handler) => {
      events.set(topic, handler as (event: unknown) => void)
      return () => events.delete(topic)
    })
  const row: TaskSnapshot = {
    taskId: 'test',
    url: 'https://example.invalid/file',
    targetPath: 'fixture.zip',
    state: 'running',
    downloadedBytes: 1,
    totalBytes: 100,
    speedBps: 1,
    percent: 1,
    code: null,
    message: null,
  }
  vi.mocked(list).mockReset().mockResolvedValue([row])
  vi.mocked(listModTasks).mockReset().mockResolvedValue([])
  const host = document.createElement('div')
  const root = createRoot(host)
  const progress = () => host.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')
  try {
    await act(async () => root.render(<DownloadsView errorMessage={String} />))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    const tick = events.get(downloads.DOWNLOADER_EVENT_PROGRESS)!
    await act(async () => {
      for (let n = 2; n <= 75; n++) tick({ ...row, downloadedBytes: n, percent: n })
      await vi.advanceTimersByTimeAsync(249)
    })
    expect(progress()).toBe('1')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    expect(progress()).toBe('75')
    expect(list).toHaveBeenCalledOnce()
    expect(listModTasks).toHaveBeenCalledOnce()
    vi.mocked(list).mockResolvedValue([
      { ...row, state: 'completed', percent: 100, downloadedBytes: 100 },
    ])
    await act(async () => events.get(downloads.DOWNLOADER_EVENT_COMPLETED)!({ taskId: row.taskId }))
    await act(async () => {
      tick({ ...row, percent: 90, downloadedBytes: 90 })
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(host.textContent).toContain('downloads.state.completed')
    expect(list).toHaveBeenCalledTimes(2)
    expect(listModTasks).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    subscribe.mockRestore()
    vi.useRealTimers()
  }
  expect(events.size).toBe(0)
})
