import { beforeAll, describe, expect, it } from 'vitest'
import { installMockHost, mockMethods } from './mock'
import { hasHost, invokeCommand, IpcError } from './ipc'

describe('mock 宿主', () => {
  beforeAll(() => {
    installMockHost()
  })

  it('装上后 hasHost() 为真，invoke 能拿到假数据', async () => {
    expect(hasHost()).toBe(true)
    const apps = await invokeCommand<{ name: string }[]>('apps.load')
    expect(apps.length).toBeGreaterThan(0)
    expect(apps[0].name).toBe('Stellaris')
  })

  it('账户请求返回已登录状态与资料', async () => {
    const state = await invokeCommand<{ signedIn: boolean; rememberedEmail: string | null }>(
      'account.state',
    )
    expect(state.signedIn).toBe(true)
    expect(state.rememberedEmail).toBe('tester@example.com')
  })

  it('未知方法按 METHOD_NOT_FOUND 拒绝', async () => {
    await expect(invokeCommand('apps.nope')).rejects.toBeInstanceOf(IpcError)
    await expect(invokeCommand('apps.nope')).rejects.toMatchObject({
      code: 'METHOD_NOT_FOUND',
    })
  })

  it('业务失败带稳定错误码', async () => {
    await expect(
      invokeCommand('account.signIn', { email: 'a@b.c', password: 'short' }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_INVALID_CREDENTIALS' })
  })

  it('方法表覆盖契约里的核心通道', () => {
    expect(mockMethods()).toEqual(
      expect.arrayContaining([
        'apps.load',
        'apps.save',
        'apps.remove',
        'modules.list',
        'account.state',
        'account.eula',
      ]),
    )
  })
})
