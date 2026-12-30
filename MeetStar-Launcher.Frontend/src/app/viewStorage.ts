/** library 表示首页，collection 表示独立的游戏库网格。 */
export type View = 'library' | 'collection' | 'settings' | 'downloads'

/** 首页通过键是否存在区分首次访问和返回首页。 */
export const VIEW_KEY = 'meetstar.view'
const PERSISTED_VIEWS: readonly View[] = ['collection', 'settings', 'downloads']

/** 读取上次停留的分区，缺失、无效或存储不可用时返回 null。 */
export function readPersistedView(): View | null {
  try {
    const value = localStorage.getItem(VIEW_KEY)
    return PERSISTED_VIEWS.includes(value as View) ? (value as View) : null
  } catch {
    return null
  }
}

/** 记录下次启动的落点，写入失败时保留当前导航。 */
export function writePersistedView(view: View): void {
  try {
    // 首页写入空串，历史里的 mods 只属于当次会话
    localStorage.setItem(VIEW_KEY, view === 'library' ? '' : view)
  } catch {
    // 记不住只影响下次启动的落点
  }
}
