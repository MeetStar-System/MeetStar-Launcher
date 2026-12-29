import { md5Hex } from './md5'

/**
 * 账户头像走 Cravatar（https://cravatar.com/developer/api/）：把邮箱规范化后取 MD5 拼进路径。
 *
 * 规范化是三步：去首尾空格 → 全部小写 → MD5。少任何一步都会算出不存在的哈希，
 * 表现是所有人都拿到默认图。哈希发送给第三方是这套服务的固有代价，只发摘要不发地址。
 *
 * d=404 的原因：不传 d 时 Cravatar 给每个未注册邮箱随机生成一张几何图，
 * 界面会拿一张随机怪图当头像；返回 404 让 <img> 走 error，回退到首字，
 * 用户看到的就是「这个账户没设头像」。
 */

const AVATAR_ORIGIN = 'https://cravatar.com/avatar/'

/** Cravatar 接受的尺寸范围；超出后它自己会夹取，这里先夹好免得发出无意义的请求 */
const MIN_SIZE = 1
const MAX_SIZE = 2048

/** 资料邮箱被打码时使用当前登录记录的完整邮箱，仅用于头像请求。 */
export function avatarEmail(
  profile: string | null | undefined,
  remembered: string | null | undefined,
): string | null {
  return [profile, remembered].find((email) => email?.trim() && !email.includes('*')) ?? null
}

/**
 * 头像地址。邮箱为空（未登录、模块缺席、资料没拿到）时返回 null，
 * 调用方据此显示首字或图标，不发请求。
 *
 * 打码邮箱（`kxx*****@q*.com` 这种）一律当作没有邮箱：Cravatar 只认完整地址算出的
 * 哈希，拿打码串去算只会永远 404，还把这串打码串的摘要发给第三方。
 */
export function cravatarUrl(email: string | null | undefined, size: number): string | null {
  const address = (email ?? '').trim().toLowerCase()
  if (address === '' || address.includes('*')) return null

  const clamped = Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(size)))
  return `${AVATAR_ORIGIN}${md5Hex(address)}?s=${clamped}&d=404`
}
