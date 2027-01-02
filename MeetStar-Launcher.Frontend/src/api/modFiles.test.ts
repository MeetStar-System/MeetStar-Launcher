import { expect, it, vi } from 'vitest'
import { watchModFiles } from './modFiles'
import { invokeCommand } from './ipc'
import { listen } from '@tauri-apps/api/event'

vi.mock('./ipc', () => ({ hasHost: () => true, invokeCommand: vi.fn(async () => {}) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))

it('同游戏共用订阅，忽略插件事件、已离开的游戏和过期处理器', async () => {
  const off = vi.fn()
  vi.mocked(listen).mockResolvedValue(off)
  const a = vi.fn()
  const b = vi.fn()
  const stopA = watchModFiles(['A'], a)
  const stopB = watchModFiles(['A', 'B'], b)
  await vi.waitFor(() => expect(invokeCommand).toHaveBeenCalledOnce())
  expect(invokeCommand).toHaveBeenCalledWith('mods_watch', { games: ['A', 'B'] })
  const dispatch = vi.mocked(listen).mock.calls[0][1]
  function emit(game: string, source = 'host') {
    dispatch({
      id: 1,
      event: 'mods-files',
      payload: { source, topic: 'mods.files', payload: { game, catalog: true, active: true } },
    })
  }
  emit('A', 'plugin')
  emit('B')
  expect(a).not.toHaveBeenCalled()
  expect(b).toHaveBeenCalledOnce()
  stopB()
  emit('B')
  emit('A')
  expect(b).toHaveBeenCalledOnce()
  expect(a).toHaveBeenCalledOnce()
  await vi.waitFor(() =>
    expect(invokeCommand).toHaveBeenLastCalledWith('mods_watch', { games: ['A'] }),
  )
  stopA()
  await vi.waitFor(() => expect(off).toHaveBeenCalledOnce())
  expect(listen).toHaveBeenCalledOnce()
  expect(invokeCommand).toHaveBeenLastCalledWith('mods_watch', { games: [] })
})
