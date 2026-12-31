import { beforeAll, describe, expect, it } from 'vitest'
import { gameOptions } from './gameOptions'
import { installMockHost, mockMethods } from './mock'
import { invokeCommand, IpcError } from './ipc'
import { loadApps, removeApp, saveApp } from './bridge'
import {
  subscribeMod,
  readActiveMods,
  applyMods,
  removeMod,
  deleteModpack,
  loadMods,
  saveModpack,
  loadModAdapters,
  modAdapter,
} from './mods'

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

  it('游戏库经模拟命令读取、改名和移除条目', async () => {
    const initial = await loadApps()
    expect(initial).not.toHaveLength(0)
    const added = { ...initial[0], name: '测试条目' }
    const renamed = { ...added, name: '改名后的测试条目' }

    try {
      await saveApp(added)
      await saveApp(renamed, added.name)
      expect(await loadApps()).toEqual([...initial, renamed])

      await removeApp(renamed.name)
      expect(await loadApps()).toEqual(initial)
    } finally {
      await removeApp(added.name)
      await removeApp(renamed.name)
    }
  })

  it('都市天际线内置项独立于模组与整合包', async () => {
    const adapters = await loadModAdapters()
    const cities = (await loadApps()).find(
      (app) => modAdapter(app, adapters)?.gameId === 'cities_skylines',
    )!
    expect(modAdapter(cities, adapters)).toMatchObject({ steamAppId: 255710, deepAnalysis: false })
    const options = await gameOptions(cities.name)
    expect(options.items.map((item) => item.id)).toContain('builtin:UnlimitedMoney')
    expect((await loadMods(cities.name)).mods).not.toContainEqual(
      expect.objectContaining({ source: 'builtin', id: 'builtin:UnlimitedMoney' }),
    )
  })

  it('整合包经 IPC 保存顺序、改名、删除', async () => {
    const apps = await loadApps()
    const adapters = await loadModAdapters()
    expect(modAdapter(apps[0], adapters)).toMatchObject({
      gameId: 'stellaris',
      steamAppId: 281990,
      deepAnalysis: true,
    })
    expect(
      modAdapter(
        apps.find((a) => a.name === 'Crusader Kings III'),
        adapters,
      ),
    ).toBeUndefined()
    const eu4 = apps.find((app) => modAdapter(app, adapters)?.gameId === 'eu4')!
    expect(modAdapter(eu4, adapters)?.deepAnalysis).toBe(true)
    const game = apps.find((app) => modAdapter(app, adapters)?.gameId === 'hoi4')!.name
    const initial = await loadMods(game)
    const ids = initial.mods.map((mod) => mod.id).reverse()
    const pack = { name: 'Test modpack', modIds: ids }
    const renamed = { ...pack, name: 'Renamed modpack' }
    try {
      await saveModpack(game, pack)
      expect((await loadMods(eu4.name)).packs).not.toContainEqual(pack)
      await saveModpack(game, renamed, pack.name)
      expect((await loadMods(game)).packs).toContainEqual(renamed)
      await expect(saveModpack(game, renamed)).rejects.toMatchObject({ code: 'MOD_INVALID' })
      await deleteModpack(game, renamed.name)
      expect((await loadMods(game)).packs).toEqual(initial.packs)
    } finally {
      await deleteModpack(game, pack.name)
      await deleteModpack(game, renamed.name)
    }
  })

  it.each(['hoi4', 'eu4'])('重新订阅保留 %s 的当前选择、文件与整合包', async (gameId) => {
    const adapters = await loadModAdapters()
    const game = (await loadApps()).find(
      (app) => modAdapter(app, adapters)?.gameId === gameId,
    )!.name
    const keep = gameId === 'hoi4'
    await applyMods(game, 'Demo')
    await removeMod(game, 'steam:1001', ['steam:1001'], keep)
    const before = structuredClone(await readActiveMods(game))
    const packs = structuredClone((await loadMods(game)).packs)
    expect(before?.entries.map((entry) => entry.id)).toEqual(
      keep ? ['local:msl_local_steam_1001.mod'] : [],
    )
    expect(before?.workshopNames?.['1001']).toBeTruthy()
    expect(before?.subscriptions).not.toContain('1001')
    await subscribeMod(game, '1001')
    expect((await subscribeMod(game, '1001')).filter((id) => id === '1001')).toHaveLength(1)
    const after = await readActiveMods(game)
    expect(after?.subscriptions).toContain('1001')
    expect(after?.entries).toEqual(before?.entries)
    expect(after?.mods).toEqual(before?.mods)
    expect((await loadMods(game)).packs).toEqual(packs)
  })
})
