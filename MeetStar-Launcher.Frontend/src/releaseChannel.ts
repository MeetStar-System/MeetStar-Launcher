export type ReleaseChannel = 'development' | 'beta' | 'preview' | 'stable'

/** 校验构建渠道。未知显式值抛错，防止发布包被标成错误的渠道。 */
export function resolveReleaseChannel(
  value: string | undefined,
  devServer: boolean,
): ReleaseChannel {
  switch (value) {
    case undefined:
    case 'development':
      return 'development'
    case 'beta':
    case 'preview':
    case 'stable':
      return devServer ? 'development' : value
    default:
      throw new Error(`Invalid MSL_RELEASE_CHANNEL: ${value}`)
  }
}

/** 非正式渠道在冷启动展示版本提示。 */
export function requiresStartupNotice(channel: ReleaseChannel): boolean {
  return channel !== 'stable'
}
