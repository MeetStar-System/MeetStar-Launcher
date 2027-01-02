/**
 * 宿主错误码 → 语言包 key 的唯一映射表。
 *
 * 宿主错误串是 `CODE: 中文说明` 形式，前端在 `ipc.ts` 里剥成 `IpcError.code` 后，
 * 界面只该按码取词条；宿主的中文说明只在没有对应词条时兜底显示。
 *
 * 为什么必须映射：宿主错误文本是中文硬编码
 * （`src-tauri/src/commands/app.rs` 的 `APP_NOT_FOUND: 找不到应用「x」。`），
 * 英文界面直接显示 message 会露出中文。
 *
 * 新增错误码时同步在 `zh-CN.ts` 与 `en-US.ts` 的 `error.*` 补词条；
 * `errorKeys.test.ts` 遍历 `IpcErrorCode` 断言这条链路不断。
 */

import { IpcErrorCode } from '../api/ipc'

/** 错误码 → `error.*` 词条 key；未列出说明该码没有专属提示，走通用兜底。 */
const CODE_TO_KEY: Record<string, string> = {
  [IpcErrorCode.INVALID_REQUEST]: 'error.invalidRequest',
  [IpcErrorCode.INVALID_PARAMS]: 'error.invalidParams',
  [IpcErrorCode.INTERNAL]: 'error.internal',
  [IpcErrorCode.NOT_IN_WEBVIEW]: 'error.notInWebview',
  [IpcErrorCode.PROCESS_QUERY_FAILED]: 'error.processQuery',
  [IpcErrorCode.APP_ALREADY_RUNNING]: 'error.appRunning',
  [IpcErrorCode.APP_NOT_FOUND]: 'error.appNotFound',
  [IpcErrorCode.EXECUTABLE_NOT_FOUND]: 'error.executableNotFound',
  [IpcErrorCode.GAME_SETTINGS_PARTIAL]: 'error.gameSettingsPartial',
  [IpcErrorCode.GAME_CONFIG_UNVERIFIED]: 'error.gameConfigUnverified',
  [IpcErrorCode.GAME_SETTINGS_ARGUMENT]: 'error.gameSettingsArgument',
  [IpcErrorCode.GAME_SETTINGS_IO]: 'error.gameSettingsIo',
  [IpcErrorCode.GAME_SETTINGS_INVALID]: 'error.gameSettingsInvalid',
  [IpcErrorCode.SAVE_EXISTS]: 'saves.exists',
  [IpcErrorCode.SAVE_IO]: 'error.saveIo',
  [IpcErrorCode.SAVE_CHANGED]: 'error.saveChanged',
  [IpcErrorCode.GAME_SETTINGS_CHANGED]: 'error.gameSettingsChanged',
  [IpcErrorCode.PROJECT_OPEN_FAILED]: 'error.linkError',
  [IpcErrorCode.STEAM_NEWS_UNAVAILABLE]: 'error.newsUnavailable',
  [IpcErrorCode.STEAM_NEWS_OPEN_FAILED]: 'error.newsError',
  [IpcErrorCode.CONFIG_IO]: 'error.configIo',
  [IpcErrorCode.MOD_PATH_INVALID]: 'modPaths.invalid',
  [IpcErrorCode.MOD_PATH_SPACE]: 'modPaths.space',
  [IpcErrorCode.MOD_PATH_CHANGED]: 'modPaths.changed',
  [IpcErrorCode.MOD_PATH_RECOVERY]: 'modPaths.recovery',
  [IpcErrorCode.MOD_PROTECTED]: 'error.modProtected',
  [IpcErrorCode.MOD_COPY_FAILED]: 'error.modCopyFailed',
  [IpcErrorCode.MOD_SUBSCRIBE_FAILED]: 'error.modSubscribeFailed',
  [IpcErrorCode.MOD_UNSUBSCRIBE_FAILED]: 'error.modUnsubscribeFailed',
  [IpcErrorCode.MOD_IO]: 'error.modIo',
  [IpcErrorCode.MOD_INVALID]: 'error.modInvalid',
  [IpcErrorCode.MOD_GAME_RUNNING]: 'error.modGameRunning',
  [IpcErrorCode.MOD_MISSING]: 'error.modMissing',
  [IpcErrorCode.MOD_UNSUPPORTED]: 'error.modUnsupported',
  [IpcErrorCode.METHOD_NOT_FOUND]: 'error.methodNotFound',

  [IpcErrorCode.ACCOUNT_UNAVAILABLE]: 'error.accountUnavailable',
  [IpcErrorCode.ACCOUNT_NOT_CONFIGURED]: 'error.accountNotConfigured',
  [IpcErrorCode.ACCOUNT_INVALID_CREDENTIALS]: 'error.accountInvalidCredentials',
  [IpcErrorCode.ACCOUNT_SESSION_EXPIRED]: 'error.accountSessionExpired',
  [IpcErrorCode.ACCOUNT_NETWORK]: 'error.accountNetwork',
  [IpcErrorCode.ACCOUNT_SERVER]: 'error.accountServer',
  [IpcErrorCode.ACCOUNT_STORAGE]: 'error.accountStorage',
  [IpcErrorCode.ACCOUNT_UNSUPPORTED]: 'error.accountUnsupported',
  [IpcErrorCode.ACCOUNT_VERIFICATION_REQUIRED]: 'error.accountVerificationRequired',

  [IpcErrorCode.DOWNLOADER_UNAVAILABLE]: 'error.downloaderUnavailable',
  [IpcErrorCode.DOWNLOADER_INVALID_URL]: 'error.downloaderInvalidUrl',
  [IpcErrorCode.DOWNLOADER_INVALID_PATH]: 'error.downloaderInvalidPath',
  [IpcErrorCode.DOWNLOADER_INVALID_PARAMS]: 'error.downloaderInvalidParams',
  [IpcErrorCode.DOWNLOADER_NETWORK]: 'error.downloaderNetwork',
  [IpcErrorCode.DOWNLOADER_SERVER]: 'error.downloaderServer',
  [IpcErrorCode.DOWNLOADER_IO]: 'error.downloaderIo',
  [IpcErrorCode.DOWNLOADER_TASK_NOT_FOUND]: 'error.downloaderTaskNotFound',
  [IpcErrorCode.DOWNLOADER_TARGET_EXISTS]: 'error.downloaderTargetExists',
  [IpcErrorCode.DOWNLOADER_CHECKSUM_MISMATCH]: 'error.downloaderChecksumMismatch',
  [IpcErrorCode.DOWNLOADER_CANCELLED]: 'error.downloaderCancelled',
  [IpcErrorCode.DOWNLOADER_INTERNAL]: 'error.downloaderInternal',

  [IpcErrorCode.PLUGIN_PACKAGE_INVALID]: 'error.pluginPackageInvalid',
  [IpcErrorCode.PLUGIN_MANIFEST_INVALID]: 'error.pluginManifestInvalid',
  [IpcErrorCode.PLUGIN_ALREADY_INSTALLED]: 'error.pluginAlreadyInstalled',
  [IpcErrorCode.PLUGIN_NOT_FOUND]: 'error.pluginNotFound',
  [IpcErrorCode.PLUGIN_DISABLED]: 'error.pluginDisabled',
  [IpcErrorCode.PLUGIN_USER_REJECTED]: 'error.pluginUserRejected',
  [IpcErrorCode.PLUGIN_PERMISSION_DENIED]: 'error.pluginPermissionDenied',
  [IpcErrorCode.PLUGIN_DEPENDENCY_MISSING]: 'error.pluginDependencyMissing',
  [IpcErrorCode.PLUGIN_DEPENDENCY_CONFLICT]: 'error.pluginDependencyConflict',
  [IpcErrorCode.PLUGIN_DEPENDENCY_CYCLE]: 'error.pluginDependencyCycle',
  [IpcErrorCode.PLUGIN_LAUNCHER_VERSION]: 'error.pluginLauncherVersion',
  [IpcErrorCode.PLUGIN_WASM_FAILED]: 'error.pluginWasmFailed',

  [IpcErrorCode.LOG_READ_DENIED]: 'error.logReadDenied',
}

/** 无专属词条时的兜底 key。 */
export const FALLBACK_ERROR_KEY = 'error.actionFailed'

/** 错误码对应的词条 key；没有映射时返回 null，调用方回退宿主 message。 */
export function errorCodeToKey(code: string | undefined): string | null {
  if (!code) return null
  return CODE_TO_KEY[code] ?? null
}

/** 映射表里的全部 key（测试与语言包对账用）。 */
export function mappedErrorKeys(): string[] {
  return Object.values(CODE_TO_KEY)
}
