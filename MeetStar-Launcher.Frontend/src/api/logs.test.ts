import { describe, expect, it } from 'vitest'
import { listLogFiles, logLevelOf, readLog } from './logs'
import { IpcError, IpcErrorCode, setMockDispatcher } from './ipc'

describe('logLevelOf', () => {
  it('解析 DEBUG 行', () => {
    expect(logLevelOf('2026-12-06 17:00:00.123 [DEBUG] [bus] 订阅已注册')).toBe('DEBUG')
  })

  it('解析 INFO 行', () => {
    expect(logLevelOf('2026-12-06 17:00:00.123 [INFO] [launcher] 启动完成')).toBe('INFO')
  })

  it('解析 WARN 行', () => {
    expect(logLevelOf('2026-12-06 17:00:00.123 [WARN] [config] 配置缺字段')).toBe('WARN')
  })

  it('解析 ERROR 行', () => {
    expect(logLevelOf('2026-12-06 17:00:00.123 [ERROR] [io] 写入失败')).toBe('ERROR')
  })

  it('时间戳不带毫秒也认', () => {
    expect(logLevelOf('2026-12-06 17:00:00 [INFO] [tag] message')).toBe('INFO')
  })

  it('级别名不在四种之内返回 UNKNOWN', () => {
    expect(logLevelOf('2026-12-06 17:00:00.123 [TRACE] [tag] message')).toBe('UNKNOWN')
  })

  it('缺少方括号返回 UNKNOWN', () => {
    expect(logLevelOf('2026-12-06 17:00:00.123 INFO tag message')).toBe('UNKNOWN')
  })

  it('缺少时间戳返回 UNKNOWN', () => {
    expect(logLevelOf('[INFO] [tag] message')).toBe('UNKNOWN')
  })

  it('空串返回 UNKNOWN', () => {
    expect(logLevelOf('')).toBe('UNKNOWN')
  })
})

describe('日志读取 API', () => {
  it('listLogFiles 返回 host.log 清单', async () => {
    expect(await listLogFiles()).toEqual(['host.log'])
  })

  it('readLog 走 log_read 命令并带上 name 参数', async () => {
    const calls: { method: string; params: unknown }[] = []
    setMockDispatcher(async (method, params) => {
      calls.push({ method, params })
      return { name: 'host.log', content: '[INFO] 内容', truncated: false }
    })
    try {
      const result = await readLog('host.log')
      expect(calls).toEqual([{ method: 'log_read', params: { name: 'host.log' } }])
      expect(result).toEqual({ name: 'host.log', content: '[INFO] 内容', truncated: false })
    } finally {
      setMockDispatcher(null)
    }
  })

  it('宿主拒绝越界文件名时把 LOG_READ_DENIED 挂到 IpcError.code', async () => {
    setMockDispatcher(async () => {
      throw 'LOG_READ_DENIED: 文件名越界'
    })
    try {
      let caught: unknown
      try {
        await readLog('../secret')
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(IpcError)
      expect((caught as IpcError).code).toBe(IpcErrorCode.LOG_READ_DENIED)
    } finally {
      setMockDispatcher(null)
    }
  })
})
