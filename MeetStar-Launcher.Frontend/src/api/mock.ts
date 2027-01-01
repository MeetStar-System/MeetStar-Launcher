import type { ModPaths, ModPathAction } from './mods'
import type { GamePreferences } from './gamePreferences'
import type { InstalledMod, LauncherApp, Modpack } from '../types'
import { setMockDispatcher } from './ipc'

/**
 * 前端 mock 宿主：浏览器预览/单测时替换 IPC 传输层，让 UI 走完整的 invoke 链路
 * （而不是各 api 模块里的 `if (!hasHost()) return []` 空实现）。
 *
 * handler 收 (cmd, payload)，返回值即命令结果，抛出的异常变成 Promise reject。
 *
 * 数据只存在内存里，刷新页面即重置。假数据的形状必须与 contracts/README.md 一致，
 * 否则界面上的「能用」是假的。
 */

const DEMO_APPS: LauncherApp[] = [
  {
    name: 'Stellaris',
    executablePath: 'C:\\Games\\Stellaris\\stellaris.exe',
    arguments: null,
    workingDirectory: 'C:\\Games\\Stellaris',
    iconPath: null,
  },
  {
    name: 'Hearts of Iron IV',
    executablePath: 'C:\\Games\\Hearts of Iron IV\\hoi4.exe',
    arguments: null,
    workingDirectory: 'C:\\Games\\Hearts of Iron IV',
    iconPath: null,
  },
  {
    name: 'Crusader Kings III',
    executablePath: 'C:\\Games\\Crusader Kings III\\binaries\\ck3.exe',
    arguments: null,
    workingDirectory: 'C:\\Games\\Crusader Kings III\\binaries',
    iconPath: null,
  },
  {
    name: 'Europa Universalis IV',
    executablePath: 'C:\\Games\\Europa Universalis IV\\eu4.exe',
    arguments: null,
    workingDirectory: 'C:\\Games\\Europa Universalis IV',
    iconPath: null,
  },
  {
    name: 'Cities: Skylines',
    executablePath: 'C:\\Games\\Cities_Skylines\\Cities.exe',
    arguments: null,
    workingDirectory: 'C:\\Games\\Cities_Skylines',
    iconPath: null,
  },
]

const DEMO_EULA = `# Paradox Interactive - User Agreement

This is a mock document served by the frontend mock host.

## Summary

1. You accept this agreement by using the launcher.
2. This document exists to exercise the Markdown renderer.

## Long Version

### 1. License

The Services are licensed, not sold.
`

interface MockState {
  apps: LauncherApp[]
  signedIn: boolean
  email: string
  remember: boolean
  newsletter: boolean
  bindings: { steam: boolean; epic: boolean }
}

const state: MockState = {
  apps: DEMO_APPS.map((app) => ({ ...app })),
  signedIn: true,
  email: 'tester@example.com',
  remember: true,
  newsletter: false,
  bindings: { steam: true, epic: false },
}

const DEMO_MODS: InstalledMod[] = [
  {
    id: 'steam:1001',
    name: 'Demo expansion',
    version: '1.0',
    supportedVersion: '1.16.*',
    source: 'steam',
    isAvailable: true,
  },
  {
    id: 'local:demo.mod',
    name: 'Demo interface',
    version: '2.0',
    supportedVersion: '1.16.*',
    source: 'local',
    isAvailable: true,
  },
]

function accountState() {
  return {
    signedIn: state.signedIn,
    userId: state.signedIn ? 'mock-user' : null,
    trustLevel: state.signedIn ? 'trusted' : null,
    expiresAt: state.signedIn ? new Date(Date.now() + 3600_000).toISOString() : null,
    provider: state.signedIn ? 'paradox' : null,
    remembered: state.remember,
    rememberedEmail: state.email,
  }
}

function profile() {
  return {
    userId: 'mock-user',
    email: state.email,
    displayName: 'Mock Tester',
    country: 'CN',
    language: 'zh-CN',
    createdAt: '2026-01-01T00:00:00Z',
  }
}

/** mock 支持的方法名（供测试断言），与 handlers 键一致 */
function createModHandlers(directory: string) {
  const cities = directory === 'Cities_Skylines'
  const mods: InstalledMod[] = cities ? [DEMO_MODS[0]] : [...DEMO_MODS]
  const workshopNames: Record<string, string> = {}
  let subscriptions = ['1001', '1002']
  const state: { activeIds: string[]; packs: Modpack[] } = {
    activeIds: cities ? [] : ['local:demo.mod'],
    packs: [{ name: 'Demo', modIds: ['steam:1001'] }],
  }
  const demoTracked = new Map<
    string,
    { id: string; game: string; source: string; itemId: string }
  >()
  const demoHistory = new Map<string, Modpack[]>()
  let pendingUpdate: Modpack | null = null

  const handlers: typeof mockHandlers = {
    mods_active: (params) =>
      params?.known === JSON.stringify(state.activeIds)
        ? null
        : {
            revision: JSON.stringify(state.activeIds),
            configured: true,
            mods: mods,
            warnings: [],
            canSubscribe: true,
            canUnsubscribe: true,
            workshopNames: { ...workshopNames },
            subscriptions: subscriptions.filter((id) => id === '1001' || !!workshopNames[id]),
            entries: state.activeIds.map((reference) => ({
              reference,
              id: reference,
              name: mods.find((mod) => mod.id === reference)?.name ?? null,
              available: mods.some((mod) => mod.id === reference),
            })),
            packs: state.packs.map((pack) => ({
              name: pack.name,
              coverIds: pack.modIds.slice(0, 4),
              count: pack.modIds.length,
              locked: false,
              matches: JSON.stringify(pack.modIds) === JSON.stringify(state.activeIds),
            })),
          },
    mods_subscriptions: () => [...subscriptions],
    mods_remove: (params) => {
      const id = String(params?.id)
      const steam = id.startsWith('steam:')
      const index = mods.findIndex((mod) => mod.id === id)
      const mod = mods[index]
      if (mod?.source === 'builtin' || (!mod && (!steam || params?.keepLocal)))
        throw new Error('MOD_PROTECTED')
      const copy =
        steam && params?.keepLocal
          ? 'local:msl_local_steam_' + id.slice(6) + (cities ? '' : '.mod')
          : null
      if (copy) mods.push({ ...mod, id: copy, source: 'local' })
      if (index >= 0) mods.splice(index, 1)
      state.activeIds = state.activeIds.flatMap((value) =>
        value !== id ? [value] : copy ? [copy] : [],
      )
      if (!steam) return null
      workshopNames[id.slice(6)] = mod?.name ?? id
      subscriptions = subscriptions.filter((item) => item !== id.slice(6))
      return [...subscriptions]
    },
    mods_reorder: (params) => {
      const order = params?.order
      if (cities) throw new Error('MOD_UNSUPPORTED')
      if (
        JSON.stringify(params?.known) !== JSON.stringify(state.activeIds) ||
        !Array.isArray(order) ||
        order.length < 2 ||
        order.length > 2000 ||
        order.length !== state.activeIds.length ||
        new Set(order).size !== order.length ||
        order.some((i) => !Number.isInteger(i) || i < 0 || i >= order.length)
      )
        throw new Error('MOD_INVALID')
      state.activeIds = order.map((i) => state.activeIds[i])
    },
    mods_toggle: (params) => {
      if (JSON.stringify(params?.known) !== JSON.stringify(state.activeIds))
        throw new Error('MOD_INVALID')
      if (typeof params?.disableIndex === 'number') state.activeIds.splice(params.disableIndex, 1)
      else if (typeof params?.enableId === 'string') state.activeIds.push(params.enableId)
    },
    mods_apply: (params) => {
      if (params?.name === '') {
        state.activeIds = []
        return
      }
      const pack = state.packs.find((item) => item.name === params?.name)
      if (!pack || pack.modIds.some((id) => !mods.some((mod) => mod.id === id)))
        throw new Error('MOD_MISSING')
      state.activeIds = [...pack.modIds]
    },
    mods_subscribe: (params) => {
      const id = String(params?.id)
      if (!/^[1-9][0-9]{0,19}$/.test(id)) throw new Error('MOD_INVALID')
      if (!subscriptions.includes(id)) subscriptions.push(id)
      workshopNames[id] ??= 'Workshop example'
      return [...subscriptions]
    },
    mods_state: () => ({
      canSubscribe: true,
      mods: mods,
      packs: state.packs,
      warnings: [],
      dataDirectory: 'C:\\Users\\tester\\Documents\\Paradox Interactive\\' + directory,
    }),
    modpack_save: (params) => {
      const pack = params?.pack as Modpack
      const original = params?.originalName
      if (
        !pack?.name.trim() ||
        state.packs.some(
          (item) => item.name.toLowerCase() === pack.name.toLowerCase() && item.name !== original,
        )
      ) {
        throw 'MOD_INVALID: Invalid modpack'
      }
      state.packs = [
        ...state.packs.filter((item) => item.name !== original),
        { ...pack, modIds: [...pack.modIds] },
      ]
      return state.packs
    },
    modpack_delete: (params) => {
      state.packs = state.packs.filter((pack) => pack.name !== params?.name)
      return state.packs
    },
    mods_import: () => null,
    modpack_track_missing: (params) => {
      const game = String(params?.game)
      const ids = params?.ids as string[]
      const before = demoTracked.size
      for (const ref of ids) {
        const id = game + '/' + ref
        const [source, itemId] = ref.split(':')
        demoTracked.set(id, { game, id, source, itemId })
      }
      const added = demoTracked.size - before
      return { added, reused: ids.length - added, skipped: 0 }
    },
    modpack_check: (params) =>
      (params?.pack as Modpack).modIds.map((id) => ({
        id,
        revision: 'demo:1',
        status: mods.some((mod) => mod.id === id && mod.isAvailable) ? 'installed' : 'missing',
        expected: null,
        actual: null,
        detail: null,
        taskId: demoTracked.get(String(params?.game) + '/' + id)?.id ?? null,
      })),
    mods_cancel_analysis: () => undefined,
    mods_analyze: (params) => ({
      orderChanges: [],
      localisation: params?.eventRequest
        ? {
            files: 2,
            definitions: 2,
            truncated: false,
            warnings: [],
            groups: [
              {
                id: 'l_english · demo_title',
                severity: 'review',
                acrossMods: (params.pack as Modpack).modIds.length > 1,
                mixedTypes: false,
                identical: false,
                locations: [0, 1].map((i) => ({
                  modId: (params.pack as Modpack).modIds[i] ?? (params.pack as Modpack).modIds[0],
                  path: 'localisation/demo_' + i + '.yml',
                  line: i + 2,
                  kind: 'l_english',
                  snippet: i ? 'A new campaign' : 'Campaign',
                  samePath: false,
                  replaced: false,
                })),
              },
            ],
          }
        : undefined,
      focuses:
        directory !== 'Stellaris' && params?.eventRequest
          ? { files: 1, definitions: 3, groups: [], warnings: [], truncated: false }
          : undefined,
      events: params?.eventRequest
        ? {
            files: 2,
            definitions: 2,
            truncated: false,
            warnings: [],
            groups: [
              {
                id: 'demo.1',
                severity: 'high',
                acrossMods: (params.pack as Modpack).modIds.length > 1,
                mixedTypes: false,
                identical: false,
                locations: [0, 1].map((i) => ({
                  modId: (params.pack as Modpack).modIds[i] ?? (params.pack as Modpack).modIds[0],
                  path: 'events/demo_' + i + '.txt',
                  line: i + 4,
                  kind: 'country_event',
                  snippet: 'id = demo.1\ntitle = demo.title_' + i,
                  samePath: false,
                  replaced: false,
                })),
              },
            ],
          }
        : undefined,
      issues: [],
      conflicts: [],
      warnings: [],
      suggestedOrder: (params?.pack as Modpack).modIds,
    }),
    modpack_preview: (params) => {
      const pack = params?.pack as Modpack
      const candidate = { name: pack.name, modIds: ['local:demo.mod', 'steam:1001', 'steam:1002'] }
      pendingUpdate = candidate
      const history = demoHistory.get(pack.name) ?? [pack]
      demoHistory.set(pack.name, history)
      return {
        token: 'demo',
        current: { number: history.length, timestamp: 0, pack, locks: null },
        candidate,
        locks: null,
        items: handlers.modpack_check({ pack: candidate }),
      }
    },
    modpack_update: (params) => {
      if (!pendingUpdate) throw new Error('MOD_INVALID')
      const pack = pendingUpdate
      pendingUpdate = null
      if (params?.copyName) {
        const copy = { ...pack, name: String(params.copyName) }
        state.packs.push(copy)
        demoHistory.set(copy.name, [copy])
        return copy
      }
      demoHistory.get(pack.name)?.push(pack)
      state.packs = state.packs.map((item) => (item.name === pack.name ? pack : item))
      return pack
    },
    modpack_history: (params) =>
      (
        demoHistory.get(String(params?.name)) ??
        state.packs.filter((pack) => pack.name === params?.name)
      ).map((pack, index) => ({ number: index + 1, timestamp: 0, pack, locks: null })),
    modpack_lock: () => state.packs,
    modpack_rollback_preview: (params) => {
      const history = demoHistory.get(String(params?.name))
      const candidate = history?.[Number(params?.number) - 1]
      if (!candidate || !history) throw new Error('MOD_INVALID')
      return {
        token: 'history',
        current: { number: history.length, timestamp: 0, pack: history.at(-1), locks: null },
        candidate,
        locks: null,
        items: handlers.modpack_check({ pack: candidate }),
      }
    },
    modpack_rollback: (params) => {
      const history = demoHistory.get(String(params?.name))
      const pack = history?.[Number(params?.number) - 1]
      if (pack) {
        history?.push(pack)
        state.packs = state.packs.map((item) => (item.name === pack.name ? pack : item))
      }
      return state.packs
    },
    mods_tasks: () =>
      [...demoTracked.values()].map((task) => ({
        ...task,
        localName: null,
        installedId: null,
        error: null,
        hasArchive: false,
      })),
    mods_task_add: (params) => ({
      id: 'mock-task',
      ...params,
      installedId: null,
      error: null,
      hasArchive: false,
    }),
    mods_task_forget: (params) => {
      demoTracked.delete(String(params?.id))
      return null
    },
    mods_task_retry: () => null,
    mods_task_install: () => 'local:mock.mod',
    modpack_import: (params) =>
      params?.compareExisting && state.packs[0]
        ? handlers.modpack_preview({ pack: state.packs[0] })
        : null,
    modpack_export: () => false,
    mods_open_folder: () => undefined,
    mods_open_page: () => undefined,
    mods_workshop_search: (params) => {
      const query = String(params?.query ?? '').toLowerCase()
      const items = Array.from({ length: 56 }, (_, index) => {
        const id = String(index + 1001)
        return {
          id,
          title: mods.find((mod) => mod.id === 'steam:' + id)?.name ?? 'Workshop example ' + id,
          description: 'Example workshop item',
          details:
            query === id
              ? {
                  ownerId: '10000000000000000',
                  created: 1680000000,
                  size: 21848705,
                  votesUp: 87,
                  votesDown: 3,
                  subscribers: 3200,
                  favorites: 127,
                  visitors: 42630,
                  previews: [],
                  children: id === '1001' ? ['1002'] : [],
                }
              : undefined,
          tags: [index % 2 ? 'Map' : 'Gameplay'],
          preview: null,
          updated: 1700000000 + index,
          subscribed: subscriptions.includes(id),
        }
      }).filter(
        (item) =>
          (!params?.tag || item.tags.includes(String(params.tag))) &&
          (!query ||
            (/^\d+$/.test(query) ? item.id === query : item.title.toLowerCase().includes(query))),
      )
      if (params?.sort === 'recent') items.reverse()
      const start = (Number(params?.page) - 1) * 50
      return { total: items.length, items: items.slice(start, start + 50) }
    },
    mods_workshop_lookup: (params) => ({ id: String(params?.id), title: 'Workshop example' }),
  }
  return handlers
}
const hoi4Handlers = createModHandlers('Hearts of Iron IV')
const preferencesByName = new Map<string, GamePreferences>()

function mockGamePreferences(params: Record<string, unknown> | null): GamePreferences | null {
  const name = String(params?.name)
  if (!['Stellaris', 'Hearts of Iron IV', 'Europa Universalis IV'].includes(name)) return null
  const monitors: [string, string][] = [['0', '1 · 1920 × 1080']]
  if (name !== 'Europa Universalis IV') monitors.push(['1', '2 · 2560 × 1440'])
  const data: GamePreferences = preferencesByName.get(name) ?? {
    revision: '0',
    debugSupported: name === 'Hearts of Iron IV',
    overrides: {},
    fields: [
      { key: 'display_index', value: '0', options: monitors, independentOptions: [] },
      {
        key: 'display_mode',
        value: 'windowed',
        options: [
          ['windowed', ''],
          ['fullscreen', ''],
          ['borderless_fullscreen', ''],
        ],
        independentOptions: [],
      },
      { key: 'fullscreen_resolution', value: '1920x1080', options: [], independentOptions: [] },
    ],
  }
  if (!preferencesByName.has(name) && name === 'Hearts of Iron IV')
    data.fields.unshift({
      key: 'renderer',
      value: 'dx11',
      options: [
        ['dx11', 'DirectX 11'],
        ['dx9_compat', 'DirectX 9 (legacy)'],
        ['opengl', 'OpenGL'],
      ],
      independentOptions: [],
    })
  const edit = params?.edit as
    | {
        revision: string
        values: Record<string, string>
        overrideChanges?: { debugMode?: string | null }
      }
    | undefined
  if (edit) {
    if (edit.revision !== data.revision) throw new Error('GAME_SETTINGS_CHANGED:')
    const mode = edit.overrideChanges?.debugMode
    if (mode === null) delete data.overrides.debugMode
    else if (mode) data.overrides.debugMode = mode
    data.fields = data.fields.map((field) => ({
      ...field,
      value: edit.values[field.key] ?? field.value,
    }))
    data.revision = String(Number(data.revision) + 1)
  }
  preferencesByName.set(name, data)
  return structuredClone(data)
}

const pathsByGame = new Map<string, ModPaths>()
function mockPaths(params: Record<string, unknown> | null): ModPaths {
  const game = String(params?.game)
  const action = params?.action as ModPathAction
  const state = pathsByGame.get(game) ?? {
    defaultDir: 'C:/Documents/Paradox Interactive/' + game + '/mod',
    workshop: [
      'D:/Steam/steamapps/workshop/content/' +
        (game === 'Stellaris' ? '281990' : game === 'Europa Universalis IV' ? '236850' : '394360'),
    ],
    directories: { roots: [] as string[], install: null as string | null },
    count: 2,
    warnings: [],
    preview: null,
  }
  const dirs = state.directories
  if (action.kind === 'add') dirs.roots.push('E:/Mods/' + game + '/' + (dirs.roots.length + 1))
  if (action.kind === 'remove') dirs.roots = dirs.roots.filter((path) => path !== action.path)
  if (action.kind === 'migrate') dirs.install = action.target
  pathsByGame.set(game, state)
  return structuredClone({
    ...state,
    preview:
      action.kind === 'preview'
        ? {
            source: dirs.install ? dirs.install + '/MSL-' + game : state.defaultDir,
            destination: action.target ? action.target + '/MSL-' + game : state.defaultDir,
            names: ['Demo expansion'],
            bytes: 12345678,
            available: 8000000000,
            token: 'mock',
          }
        : null,
  })
}

const stellarisHandlers = createModHandlers('Stellaris')
const saveLibraries = new Map<string, import('./gameSaves').SaveLibrary>()
function mockSaveLibrary(name: string): import('./gameSaves').SaveLibrary {
  const cached = saveLibraries.get(name)
  if (cached) return cached
  const isCities = name === 'Cities: Skylines'
  const library: import('./gameSaves').SaveLibrary = {
    directory: isCities ? 'Colossal Order / Cities_Skylines / Saves' : 'Documents / save games',
    isCustom: false,
    files:
      name === 'Hearts of Iron IV'
        ? [
            {
              name: 'campaign.hoi4',
              saveType: 'manual',
              revision: 'demo-1',
              modifiedAt: Date.now(),
              bytes: 34720000,
            },
          ]
        : isCities
          ? [{ name: 'Harbor.crp', revision: 'cities-1', modifiedAt: Date.now(), bytes: 6555258 }]
          : [],
    backups: [],
    cloudStatus: 'ready',
    cloud:
      name === 'Hearts of Iron IV'
        ? [
            {
              name: 'autosave.hoi4',
              revision: 'cloud-1',
              modifiedAt: Date.now(),
              bytes: 16500000,
              saveType: 'auto',
            },
          ]
        : isCities
          ? [
              {
                name: 'Riverfront.crp',
                revision: 'cities-cloud-1',
                modifiedAt: Date.now(),
                bytes: 7840000,
              },
            ]
          : [],
  }
  saveLibraries.set(name, library)
  return library
}

const demoOptions = new Map<string, import('./gameOptions').GameOptions>()
const citiesHandlers = createModHandlers('Cities_Skylines')
const eu4Handlers = createModHandlers('Europa Universalis IV')
export const mockHandlers: Record<string, (params: Record<string, unknown> | null) => unknown> = {
  list_apps: () => [...state.apps],
  game_preferences: mockGamePreferences,
  mods_paths: mockPaths,
  mods_adapters: () => [
    {
      executable: 'stellaris',
      gameId: 'stellaris',
      steamAppId: 281990,
      directory: 'Stellaris',
      deepAnalysis: true,
    },
    {
      executable: 'cities',
      gameId: 'cities_skylines',
      steamAppId: 255710,
      directory: 'Cities_Skylines',
      deepAnalysis: false,
    },
    {
      executable: 'hoi4',
      gameId: 'hoi4',
      steamAppId: 394360,
      directory: 'Hearts of Iron IV',
      deepAnalysis: true,
    },
    {
      executable: 'eu4',
      gameId: 'eu4',
      steamAppId: 236850,
      directory: 'Europa Universalis IV',
      deepAnalysis: true,
    },
  ],
  ...Object.fromEntries(
    Object.keys(hoi4Handlers).map((key) => [
      key,
      (params: Record<string, unknown> | null) =>
        (params?.game === 'Stellaris'
          ? stellarisHandlers
          : params?.game === 'Cities: Skylines'
            ? citiesHandlers
            : params?.game === 'Europa Universalis IV'
              ? eu4Handlers
              : hoi4Handlers)[key](params),
    ]),
  ),
  save_app: (params) => {
    // 逐条保存（{ app, originalName? }）；整表数组是历史调用形状，兼容保留
    if (Array.isArray(params)) {
      state.apps = params as unknown as LauncherApp[]
      return null
    }
    const app = params?.app as LauncherApp | undefined
    if (!app) throw { code: 'INVALID_PARAMS', message: '缺少 app 参数' }
    const originalName = params?.originalName as string | undefined
    const index = state.apps.findIndex((a) => a.name === (originalName ?? app.name))
    if (index >= 0) state.apps[index] = app
    else state.apps.push(app)
    return null
  },
  remove_app: (params) => {
    const name = String(params?.name ?? '')
    state.apps = state.apps.filter((a) => a.name !== name)
    return null
  },
  scan_games: () => {
    const known = new Set(state.apps.map((app) => app.executablePath.toLowerCase()))
    const fresh = DEMO_APPS.filter((app) => !known.has(app.executablePath.toLowerCase()))
    state.apps.push(...fresh)
    return fresh
  },
  game_options: (params) => {
    const game = String(params?.game)
    const cities = game === 'Cities: Skylines'
    const previous = demoOptions.get(game) ?? {
      revision: '0',
      items: cities
        ? ['UnlimitedMoney', 'HardMode', 'UnlimitedOilAndOre', 'UnlimitedSoil', 'UnlockAll'].map(
            (name, index) => ({
              id: 'builtin:' + name,
              name,
              enabled: index === 0,
              source: 'cities',
            }),
          )
        : [
            {
              id: 'dlc/sample/demo.dlc',
              name: 'Historical German Portraits',
              enabled: true,
              source: 'dlc',
              category: 'content',
            },
            {
              id: 'integrated_dlc/sample/demo.dlc',
              name: 'Together for Victory',
              enabled: null,
              source: 'integrated_dlc',
              category: 'expansion',
            },
          ],
    }
    const change = params?.change as { enabled: string[]; revision: string } | null
    if (!change) return previous
    if (previous.revision !== change.revision) throw new Error('GAME_SETTINGS_CHANGED')
    const result = {
      revision: String(Number(previous.revision) + 1),
      items: previous.items.map((item) => ({
        ...item,
        enabled: item.enabled === null ? null : change.enabled.includes(item.id),
      })),
    }
    demoOptions.set(game, result)
    return result
  },
  running_apps: () => [],
  game_saves: (params) => structuredClone(mockSaveLibrary(String(params?.name))),
  game_saves_batch: (params) => {
    const library = mockSaveLibrary(String(params?.name))
    const operation = params?.operation
    const source = ['recycle', 'restore', 'exportBackup'].includes(String(operation))
      ? library.backups
      : ['copyCloud', 'exportCloud'].includes(String(operation))
        ? (library.cloud ?? [])
        : library.files
    const targets = params?.files as { file: string; revision: string }[]
    const failures: { file: string; code: string }[] = []
    for (const target of targets) {
      const index = source.findIndex(
        (file) => file.name === target.file && file.revision === target.revision,
      )
      if (index < 0) {
        failures.push({ file: target.file, code: 'SAVE_CHANGED' })
        continue
      }
      if (
        operation === 'backup' ||
        operation === 'delete' ||
        operation === 'restore' ||
        operation === 'copyCloud'
      ) {
        const destination = source === library.files ? library.backups : library.files
        const original = source[index]
        let name = original.name
        let n = 1
        while (destination.some((file) => file.name === name))
          name = original.name.replace(/(\.[^.]+)$/, ' (' + n++ + ')$1')
        destination.unshift({ ...original, name, revision: crypto.randomUUID() })
      }
      if (operation === 'recycle' || operation === 'delete') source.splice(index, 1)
    }
    return { succeeded: targets.length - failures.length, failures }
  },
  game_resume_target: (params) =>
    params?.name === 'Hearts of Iron IV'
      ? {
          name: 'campaign.hoi4',
          title: '1939.09.01 · GER',
          revision: 'demo-1',
          modifiedAt: Date.now(),
        }
      : null,
  launch_app: (params) => {
    // 浏览器里没法真的启动进程，留个日志方便确认链路走通
    console.warn('[mock] app.launch', params)
    return null
  },
  config_path: () => 'C:\\Users\\tester\\AppData\\Local\\MeetStar-Launcher\\config.json',
  open_config_folder: () => null,
  dialog_pick_executable: () => 'C:\\Games\\Stellaris\\stellaris.exe',
  dialog_pick_folder: () => 'C:\\Games',
  dialog_pick_image: () => null,
  dialog_pick_wallpaper: () => null,
  modules_list: () => ['accounts'],

  'account.state': () => accountState(),
  'account.restore': () => (state.remember ? accountState() : null),
  'account.signIn': (params) => {
    const password = String(params?.password ?? '')
    if (password.length < 8) {
      throw { code: 'ACCOUNT_INVALID_CREDENTIALS', message: '邮箱或密码不正确' }
    }
    state.signedIn = true
    state.email = String(params?.email ?? state.email)
    state.remember = Boolean(params?.remember)
    return accountState()
  },
  'account.signOut': () => {
    state.signedIn = false
    return null
  },
  'account.profile': () => profile(),
  'account.bindings': () => [
    {
      platform: 'steam',
      platformUserId: state.bindings.steam ? '76561198000000000' : null,
      linked: state.bindings.steam,
    },
    {
      platform: 'epic',
      platformUserId: state.bindings.epic ? 'mock-epic' : null,
      linked: state.bindings.epic,
    },
  ],
  'account.platforms': () => [
    { platform: 'steam', ready: true, reason: null },
    { platform: 'epic', ready: true, reason: null },
  ],
  'account.steam.games': () => [
    { appId: 281990, name: 'Stellaris', installDir: 'C:\\Games\\Stellaris' },
  ],
  'account.epic.begin': () => ({
    userCode: 'MOCK-1234',
    verificationUri: 'https://example.invalid/device',
    verificationUriComplete: 'https://example.invalid/device?code=MOCK-1234',
    expiresIn: 600,
  }),
  'account.epic.status': () => ({ state: 'idle', message: null }),
  'account.epic.cancel': () => null,
  'account.epic.open': () => null,
  'account.bind': (params) => {
    const platform = String(params?.platform ?? '')
    if (platform === 'steam' || platform === 'epic') state.bindings[platform] = true
    return null
  },
  'account.unbind': (params) => {
    const platform = String(params?.platform ?? '')
    if (platform === 'steam' || platform === 'epic') state.bindings[platform] = false
    return null
  },
  'account.register': () => null,
  'account.newsletter.get': () => state.newsletter,
  'account.newsletter.set': (params) => {
    state.newsletter = Boolean(params?.subscribed)
    return null
  },
  'account.eula': () => ({
    title: null,
    version: null,
    body: DEMO_EULA,
    url: 'https://legal.paradoxplaza.com/eula',
  }),
}

/**
 * 处理一条请求。账户命令走 account_invoke 通道（method/payload 拆包），
 * 其余直接按命令名查表；未知命令按 METHOD_NOT_FOUND 报错。
 */
function dispatch(cmd: string, payload: Record<string, unknown> | null): unknown {
  if (cmd === 'account_invoke') {
    const method = String(payload?.method ?? '')
    const inner = (payload?.payload ?? null) as Record<string, unknown> | null
    const handler = mockHandlers[`account.${method}`]
    if (!handler) throw { code: 'METHOD_NOT_FOUND', message: `未知方法 account.${method}` }
    return handler(inner)
  }

  const handler = mockHandlers[cmd]
  if (!handler) {
    throw { code: 'METHOD_NOT_FOUND', message: `未知方法 ${cmd}` }
  }
  return handler(payload)
}

/** mock 宿主支持的方法名，供调试与测试断言用 */
export function mockMethods(): string[] {
  return Object.keys(mockHandlers)
}

/**
 * 把 mock 装到 ipc.ts 的 invokeCommand 上，必须在 createApp 之前调用：
 * 装上后 invokeCommand 全部走 mock 链路，UI 拿到完整功能而不依赖 Tauri 宿主。
 */
export function installMockHost(): void {
  setMockDispatcher(async (method, params) =>
    dispatch(method, params as Record<string, unknown> | null),
  )
}
