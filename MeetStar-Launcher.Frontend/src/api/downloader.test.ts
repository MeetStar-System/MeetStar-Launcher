import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { IpcError, IpcErrorCode, setMockDispatcher } from './ipc'
import { enqueue, list, onDownloaderEvent, pause, type TaskSnapshot } from './downloader'

interface RecordedCall {
  method: string
  params: unknown
}

const SNAPSHOT: TaskSnapshot = {
  taskId: 'task-1',
  url: 'https://example.com/pkg.zip',
  targetPath: 'C:\\Games\\pkg.zip',
  state: 'running',
  downloadedBytes: 512,
  totalBytes: 1024,
  speedBps: 256,
  percent: 50,
  code: null,
  message: null,
}

let calls: RecordedCall[] = []
let pendingError: string | null = null

beforeEach(() => {
  calls = []
  pendingError = null
  setMockDispatcher(async (method, params) => {
    calls.push({ method, params })
    if (pendingError !== null) throw pendingError
    const inner = params as { method: string; payload: Record<string, unknown> }
    switch (inner.method) {
      case 'enqueue':
        return { taskId: 'task-1' }
      case 'list':
        return [SNAPSHOT]
      case 'pause':
        return undefined
      default:
        throw `METHOD_NOT_FOUND: 未知方法 ${inner.method}`
    }
  })
})

afterAll(() => {
  setMockDispatcher(null)
})

describe('downloader IPC 封装', () => {
  it('enqueue 返回 taskId，且走 downloader_invoke 并原样透传 payload', async () => {
    const params = {
      url: 'https://example.com/pkg.zip',
      targetPath: 'C:\\Games\\pkg.zip',
      sha256: 'abcd',
      overwrite: true,
    }
    const result = await enqueue(params)
    expect(result.taskId).toBe('task-1')
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe('downloader_invoke')
    expect(calls[0].params).toEqual({ method: 'enqueue', payload: params })
  })

  it('list 返回快照数组且带空对象入参', async () => {
    const tasks = await list()
    expect(tasks).toEqual([SNAPSHOT])
    expect(calls[0].params).toEqual({ method: 'list', payload: {} })
  })

  it('pause 把 taskId 放进 payload', async () => {
    await pause({ taskId: 't-42' })
    expect(calls[0].params).toEqual({ method: 'pause', payload: { taskId: 't-42' } })
  })

  it('宿主抛稳定码前缀时 reject 的 IpcError.code 为 DOWNLOADER_NETWORK', async () => {
    pendingError = 'DOWNLOADER_NETWORK: 连接被重置'
    let caught: unknown
    try {
      await enqueue({
        url: 'https://example.com/pkg.zip',
        targetPath: 'C:\\Games\\pkg.zip',
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(IpcError)
    expect((caught as IpcError).code).toBe(IpcErrorCode.DOWNLOADER_NETWORK)
  })

  // jsdom 里 isTauri() 为 false，订阅必须走降级分支而不能触达 Tauri 事件总线
  it('浏览器预览下订阅事件返回可调用的空取消函数', async () => {
    const unlisten = await onDownloaderEvent('downloader.progress', () => {})
    expect(typeof unlisten).toBe('function')
    expect(() => unlisten()).not.toThrow()
  })
})
