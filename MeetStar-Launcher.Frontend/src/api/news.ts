import type { AppLocale } from '../i18n'
import { hasHost, invokeCommand } from './ipc'

/** Steam 公告的时间为 Unix 秒，配图缺失时展示标题。 */
export interface NewsItem {
  gid: string
  title: string
  date: number
  image: string | null
}

/** 无宿主时隐藏资讯，宿主错误交给页面记录。 */
export async function loadNews(name: string, locale: AppLocale): Promise<NewsItem[]> {
  if (!hasHost()) return []
  return invokeCommand<NewsItem[]>('steam_news', { name, locale })
}

/** 请求系统浏览器打开缓存中的公告，失败时页面提示。 */
export function openNews(gid: string, locale: AppLocale): Promise<void> {
  return invokeCommand<void>('steam_news_open', { gid, locale })
}
