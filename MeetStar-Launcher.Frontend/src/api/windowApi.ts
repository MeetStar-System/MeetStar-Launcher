/**
 * 窗口命令封装。宿主换成 Tauri 2 后走 @tauri-apps/api/webviewWindow；
 * 浏览器预览下降级为空操作。
 *
 * 自定义标题栏配套：原生边框由 tauri.conf.json 的 decorations:false 关闭，
 * 拖拽区靠模板上的 data-tauri-drag-region 属性（Tauri 运行时注入的行为）。
 */

import { hasHost } from './ipc'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'

const currentWindow = () => getCurrentWebviewWindow()

export async function minimizeWindow(): Promise<void> {
  if (!hasHost()) return
  await currentWindow().minimize()
}

/** 切换最大化/还原，返回切换后的状态。 */
export async function toggleMaximizeWindow(): Promise<'maximized' | 'normal'> {
  if (!hasHost()) return 'normal'
  await currentWindow().toggleMaximize()
  return (await currentWindow().isMaximized()) ? 'maximized' : 'normal'
}

export async function closeWindow(): Promise<void> {
  if (!hasHost()) return
  await currentWindow().close()
}

/**
 * 订阅最大化状态变化（双击标题栏拖拽区、系统贴靠都会改变状态，
 * 不订阅的话按钮图标与真实状态脱节）。返回取消订阅函数。
 */
export async function onMaximizeChanged(
  handler: (maximized: boolean) => void,
): Promise<() => void> {
  if (!hasHost()) return () => {}
  const win = currentWindow()
  const unResize = await win.onResized(async () => {
    handler(await win.isMaximized())
  })
  return unResize
}
