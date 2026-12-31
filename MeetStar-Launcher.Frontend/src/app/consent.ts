const versions = { launcher: '1.0', account: '1.2' }
type Scope = keyof typeof versions

/** 缺失、版本过旧或无法读取时都需重新确认。 */
export function hasConsent(scope: Scope): boolean {
  try {
    return localStorage.getItem(`msl.consent.${scope}`) === versions[scope]
  } catch {
    return false
  }
}

/** 写入失败时，调用方仍以组件状态保留本次会话的选择。 */
export function rememberConsent(scope: Scope): void {
  try {
    localStorage.setItem(`msl.consent.${scope}`, versions[scope])
  } catch (error) {
    console.warn('无法保存协议版本', error)
  }
}
