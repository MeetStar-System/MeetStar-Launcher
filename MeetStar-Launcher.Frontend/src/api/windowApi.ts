import { hasHost } from './ipc'
import { getCurrentWindow } from '@orielweb/api/window'

/**
 * 窗口命令封装。旧宿主的 window.* 命令改为 OrielWeb 内建 win.* 族
 * （@orielweb/api 的 Window 句柄现发命令），浏览器预览下降级为空操作。
 */

const currentWindow = () => getCurrentWindow()

export async function minimizeWindow(): Promise<void> {
  if (!hasHost()) return
  await currentWindow().minimize()
}

/** 切换最大化/还原，返回切换后的状态 */
export async function toggleMaximizeWindow(): Promise<'maximized' | 'normal'> {
  if (!hasHost()) return 'normal'
  await currentWindow().toggleMaximize()
  return (await currentWindow().isMaximized()) ? 'maximized' : 'normal'
}

export async function closeWindow(): Promise<void> {
  if (!hasHost()) return
  await currentWindow().close()
}
