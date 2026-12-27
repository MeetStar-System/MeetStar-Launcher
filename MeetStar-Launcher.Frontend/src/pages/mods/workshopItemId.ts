/** 从编号或官方详情链接提取工坊编号，格式无效时返回空串。宿主仍会校验游戏归属。 */
export function workshopItemId(input: string): string {
  let id = input.trim()
  if (/^https?:\/\//i.test(id)) {
    try {
      const url = new URL(id)
      if (
        url.hostname !== 'steamcommunity.com' ||
        url.port ||
        url.username ||
        url.password ||
        !/^\/(sharedfiles|workshop)\/filedetails\/?$/.test(url.pathname) ||
        url.searchParams.getAll('id').length !== 1
      )
        return ''
      id = url.searchParams.get('id') ?? ''
    } catch {
      return ''
    }
  }
  return /^[1-9][0-9]{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n ? id : ''
}
