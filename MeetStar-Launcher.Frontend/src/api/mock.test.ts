import { beforeAll, describe, expect, it } from 'vitest'
import { installMockHost, mockMethods } from './mock'
import { invokeCommand, IpcError } from './ipc'

describe('mock 宿主', () => {
  beforeAll(() => {
    installMockHost()
  })

  it('装上 mock 后 invoke 走 mock 链路，能拿到假数据', async () => {
    // hasHost() 反映真实环境（Node 单测里是 false），invokeCommand 的 mock 装载口独立于它
    const apps = await invokeCommand<{ name: string }[]>('list_apps')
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
        'list_apps',
        'save_app',
        'remove_app',
        'modules_list',
        'account.state',
        'account.eula',
      ]),
    )
  })
})
