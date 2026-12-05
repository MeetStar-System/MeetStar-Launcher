import type { LauncherApp } from '../types'
import { mockIPC } from '@orielweb/api/mocks'

/**
 * 前端 mock 宿主：浏览器预览/单测时替换 IPC 传输层，让 UI 走完整的 invoke 链路
 * （而不是各 api 模块里的 `if (!hasHost()) return []` 空实现）。
 *
 * 从自研 postMessage mock 迁移到 @orielweb/api 的 mockIPC：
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
export const mockHandlers: Record<string, (params: Record<string, unknown> | null) => unknown> = {
  'apps.load': () => state.apps,
  'apps.save': (params) => {
    // 新契约：逐条保存（{ app, originalName? }）；整表数组仅旧协议兼容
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
  'apps.remove': (params) => {
    const name = String(params?.name ?? '')
    state.apps = state.apps.filter((a) => a.name !== name)
    return null
  },
  'apps.detectParadox': () => [DEMO_APPS[0]],
  'app.launch': (params) => {
    // 浏览器里没法真的启动进程，留个日志方便确认链路走通
    console.warn('[mock] app.launch', params)
    return null
  },
  'config.getPath': () => 'C:\\Users\\tester\\AppData\\Roaming\\MeetStar-Launcher\\apps.json',
  'config.openFolder': () => null,
  'dialog.pickExecutable': () => 'C:\\Games\\Stellaris\\stellaris.exe',
  'dialog.pickFolder': () => 'C:\\Games',
  'dialog.pickImage': () => null,
  'dialog.pickWallpaper': () => null,
  'modules.list': () => ['accounts'],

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
    verificationUri: 'https://www.epicgames.com/activate',
    verificationUriComplete: 'https://www.epicgames.com/activate?code=MOCK-1234',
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

/** 处理一条请求；未知方法按 METHOD_NOT_FOUND 报错 */
function dispatch(cmd: string, payload: Record<string, unknown> | null): unknown {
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
 * 把 mock 装到 @orielweb/api 的传输层上，必须在 createApp 之前调用：
 * 各 api 模块的 hasHost()（isTauri）在装上后返回 true，走完整 invoke 链路。
 */
export function installMockHost(): void {
  mockIPC(dispatch)
}
