/** 记住首页当前选中的游戏，重启后仍回到同一款游戏 */
const SELECTED_KEY = 'meetstar.selected'

export function readSelectedGame(): string | null {
  try {
    const value = localStorage.getItem(SELECTED_KEY)?.trim()
    return value || null
  } catch {
    return null
  }
}

export function writeSelectedGame(name: string | null): void {
  try {
    if (name) localStorage.setItem(SELECTED_KEY, name)
    else localStorage.removeItem(SELECTED_KEY)
  } catch {
    // 记不住只影响下次启动时的选中态
  }
}
