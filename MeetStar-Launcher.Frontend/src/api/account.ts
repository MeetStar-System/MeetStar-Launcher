import { invokeCommand, hasHost, IpcError } from './ipc'

/**
 * 账户 IPC 封装（account.*）。契约见主仓 contracts/README.md。
 * 浏览器预览下（无宿主）返回未登录状态，界面可正常渲染。
 *
 * 账户统一走 account_invoke 通道：方法名表在 src-tauri 的装配位，宿主不解释语义。
 */
async function accountInvoke<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  return invokeCommand<T>('account_invoke', { method, payload: params ?? null })
}

/** 支持的第三方平台。Xbox 已移除（XSTS 需微软 GDK 的 MSIX 包身份，桌面进程拿不到）。 */
export type AccountPlatform = 'steam' | 'epic'

export interface AccountState {
  signedIn: boolean
  userId: string | null
  trustLevel: string | null
  expiresAt: string | null
  provider: string | null
  remembered: boolean
  rememberedEmail: string | null
}

export interface AccountProfile {
  userId: string | null
  email: string | null
  displayName: string | null
  country: string | null
  language: string | null
  createdAt: string | null
}

export interface PlatformBinding {
  platform: AccountPlatform
  platformUserId: string | null
  linked: boolean
}

export interface EulaInfo {
  title: string | null
  version: string | null
  body: string | null
  url: string | null
}

export interface RegistrationInput {
  email: string
  password: string
  country: string
  dateOfBirth: string
  marketingPermission: boolean
  loyaltyProgram: boolean
  partnerAdvertising: boolean
}

export interface PlatformTicket {
  appId?: number
  ticket?: string
  idToken?: string
  xstsToken?: string
  xstsSignature?: string
}

const SIGNED_OUT: AccountState = {
  signedIn: false,
  userId: null,
  trustLevel: null,
  expiresAt: null,
  provider: null,
  remembered: false,
  rememberedEmail: null,
}

export type AccountUnavailableCode = 'ACCOUNT_UNAVAILABLE' | 'ACCOUNT_NOT_CONFIGURED'

/** 返回账户模块缺席或协议配置缺失的错误码，其他错误返回 null。 */
export function accountUnavailableCode(error: unknown): AccountUnavailableCode | null {
  if (!(error instanceof IpcError)) return null
  const { code } = error
  return code === 'ACCOUNT_UNAVAILABLE' || code === 'ACCOUNT_NOT_CONFIGURED' ? code : null
}

export async function getAccountState(): Promise<AccountState> {
  if (!hasHost()) return { ...SIGNED_OUT }
  return accountInvoke<AccountState>('state')
}

/** 用本地记住的凭据静默续期；无存档/已失效时返回 null */
export async function restoreAccount(): Promise<AccountState | null> {
  if (!hasHost()) return null
  return accountInvoke<AccountState | null>('restore')
}

export async function signIn(
  email: string,
  password: string,
  remember: boolean,
): Promise<AccountState> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  return accountInvoke<AccountState>('signIn', { email, password, remember })
}

export async function signOut(): Promise<void> {
  if (!hasHost()) return
  await accountInvoke('signOut')
}

export async function getAccountProfile(): Promise<AccountProfile> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  return accountInvoke<AccountProfile>('profile')
}

export async function getAccountBindings(): Promise<PlatformBinding[]> {
  if (!hasHost()) return []
  return accountInvoke<PlatformBinding[]>('bindings')
}

export interface PlatformStatus {
  platform: AccountPlatform
  ready: boolean
  /** ready=false 时说明缺什么（缺 dll、Steam 未运行等），直接展示给用户 */
  reason?: string | null
}

/** 本机 Steam 库里识别到的 Paradox 游戏；多于一款时让用户选，选中的 appId 随绑定传回 */
export interface SteamGame {
  appId: number
  name: string
  installDir: string
}

/** Epic 设备码授权：userCode 给用户看，verificationUriComplete 直接打开即可登录 */
export interface EpicDeviceCode {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
}

export type EpicAuthState = 'idle' | 'pending' | 'succeeded' | 'failed'

export interface EpicAuthStatus {
  state: EpicAuthState
  message?: string | null
}

export async function getPlatformStatuses(): Promise<PlatformStatus[]> {
  if (!hasHost()) return []
  return accountInvoke<PlatformStatus[]>('platforms')
}

export async function getSteamGames(): Promise<SteamGame[]> {
  if (!hasHost()) return []
  return accountInvoke<SteamGame[]>('steam.games')
}

/** 发起 Epic 绑定：拿到设备码后展示，后台会轮询并在用户完成授权时自动绑定 */
export async function beginEpicSignIn(): Promise<EpicDeviceCode> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  return accountInvoke<EpicDeviceCode>('epic.begin')
}

export async function getEpicAuthStatus(): Promise<EpicAuthStatus> {
  if (!hasHost()) return { state: 'idle' }
  return accountInvoke<EpicAuthStatus>('epic.status')
}

export async function cancelEpicSignIn(): Promise<void> {
  if (!hasHost()) return
  await accountInvoke('epic.cancel')
}

/** 重新打开 Epic 授权页（浏览器被误关时用） */
export async function openEpicVerificationPage(): Promise<void> {
  if (!hasHost()) return
  await accountInvoke('epic.open')
}

export async function bindPlatform(
  platform: AccountPlatform,
  ticket: PlatformTicket = {},
): Promise<void> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  await accountInvoke('bind', { platform, ...ticket })
}

export async function unbindPlatform(platform: AccountPlatform): Promise<void> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  await accountInvoke('unbind', { platform })
}

export async function registerAccount(input: RegistrationInput): Promise<void> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  await accountInvoke('register', { ...input })
}

export async function getNewsletterStatus(): Promise<boolean> {
  if (!hasHost()) return false
  return accountInvoke<boolean>('newsletter.get')
}

export async function setNewsletterStatus(subscribed: boolean): Promise<void> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  await accountInvoke('newsletter.set', { subscribed })
}

export async function getEula(): Promise<EulaInfo> {
  if (!hasHost()) throw new IpcError('NOT_IN_WEBVIEW', '不在 Tauri 宿主中运行')
  return accountInvoke<EulaInfo>('eula')
}

/** 官网页面只读取正文，模板节点留在惰性文档中，避免加载远程资源。 */
export async function readParadoxAgreement(): Promise<EulaInfo> {
  const html = await invokeCommand<string>('paradox_agreement', { action: 'read' })
  const template = document.createElement('template')
  template.innerHTML = html
  const main = template.content.querySelector('main .main-content')
  const title = main?.querySelector('h1')?.textContent?.trim()
  if (!main || !title || !main.querySelector('p')?.textContent?.trim())
    throw new Error('EMPTY_EULA')
  main.querySelectorAll('script,style,iframe,aside,nav,noscript').forEach((node) => node.remove())
  main.querySelectorAll('br').forEach((node) => node.replaceWith('\n'))
  main
    .querySelectorAll('li')
    .forEach((node) =>
      node.prepend(
        node.parentElement?.tagName === 'OL'
          ? String(Array.from(node.parentElement.children).indexOf(node) + 1) + '. '
          : '• ',
      ),
    )
  main.querySelectorAll('h1,h2,h3,p,li').forEach((node) => node.after('\n\n'))
  return {
    title,
    body: main.textContent.trim().replace(/\n\s*\n/g, '\n\n'),
    version: null,
    url: null,
  }
}

/** 只允许打开官方固定地址，系统浏览器启动失败时由调用方提示。 */
export async function openParadoxAgreement(): Promise<void> {
  if (hasHost()) return invokeCommand('paradox_agreement', { action: 'open' })
  window.open('https://legal.paradoxplaza.com/eula', '_blank', 'noopener,noreferrer')
}
