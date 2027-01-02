import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import { LocaleProvider } from '../i18n/react'
import * as api from '../api/launchTasks'
import { useLaunchTasks } from './useLaunchTasks'

function Probe() {
  const { tasks } = useLaunchTasks(true)
  return tasks.map((task) => task.stage).join(',')
}
it('忽略订阅后迟到的启动快照和重复事件，卸载时释放监听', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const off = vi.fn()
  let push!: (value: api.Snapshot) => void
  const current: api.Snapshot = {
    revision: 3,
    tasks: [
      {
        id: 1,
        name: 'game',
        stage: 'checking',
        warning: null,
        memory: null,
        exitCode: null,
        diagnosis: null,
        errorCode: null,
        startedAt: 1,
        updatedAt: 2,
      },
    ],
  }
  vi.spyOn(api, 'subscribeTasks').mockImplementation(async (accept) => {
    push = accept
    accept(current)
    return off
  })
  vi.spyOn(api, 'readTasks').mockResolvedValue({ revision: 2, tasks: [] })
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <Probe />
        </LocaleProvider>,
      ),
    )
    expect(host.textContent).toBe('checking')
    await act(async () => push({ revision: 3, tasks: [] }))
    expect(host.textContent).toBe('checking')
    await act(async () =>
      push({ revision: 4, tasks: [{ ...current.tasks[0], stage: 'cancelled' }] }),
    )
    expect(host.textContent).toBe('cancelled')
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
  expect(off).toHaveBeenCalledOnce()
})
