const versions = { launcher: '1.0', account: '1.2', paradox: '1.0' }
type Scope = keyof typeof versions

/** 缺失、版本过旧或无法读取时都需重新确认。 */
export function hasConsent(scope: Scope): boolean {
  try {
    return localStorage.getItem(`msl.consent.${scope}`) === versions[scope]
  } catch {
    return false
  }
}

// 平台未返回文档版本，paradox 标记本地确认流程版本。
/** 两项确认齐全后才允许读取账号缓存或自动恢复会话。 */
export function hasAccountConsent(): boolean {
  return hasConsent('account') && hasConsent('paradox')
}

/** 写入失败时，调用方仍以组件状态保留本次会话的选择。 */
export function rememberConsent(scope: Scope): void {
  try {
    localStorage.setItem(`msl.consent.${scope}`, versions[scope])
  } catch (error) {
    console.warn('无法保存协议版本', error)
  }
}
