/**
 * 窗口命令封装，走 @tauri-apps/api/webviewWindow；浏览器预览下降级为空操作。
 *
 * 自定义标题栏配套：原生边框由 tauri.conf.json 的 decorations:false 关闭。
 * 拖拽不依赖模板上的 data-tauri-drag-region：Tauri 的 drag.js 注入脚本运行在
 * 隔离世界，它调用的 start_dragging 与页面主世界的 IPC 不是同一套对象，
 * 实机表现为标题栏按住后窗口不动。改由组件在主世界显式调用 startDragging。
 */

import { hasHost, invokeCommand } from './ipc'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'

const currentWindow = () => getCurrentWebviewWindow()

/** 滑动时只预览原生轮廓，松手时仍由外观保存命令落盘。 */
export async function previewWindowRadius(radius: number): Promise<void> {
  if (hasHost()) await invokeCommand('window_radius_preview', { radius })
}

/** 订阅原生加载窗向主窗口的交接，调用方应在通知首屏就绪前建立监听。 */
export async function onStartupMainShown(handler: () => void): Promise<() => void> {
  if (!hasHost()) return () => {}
  return currentWindow().listen('startup-mainShown', handler)
}

/** 主窗口已经显示时返回真，供交接事件丢失时恢复入场。 */
export async function isMainWindowVisible(): Promise<boolean> {
  return hasHost() && (await currentWindow().isVisible())
}

export async function minimizeWindow(): Promise<void> {
  if (!hasHost()) return
  await currentWindow().minimize()
}

/**
 * 开始拖动窗口。必须在 mousedown 的同步调用栈里发起：
 * 平台实现依赖「鼠标按键仍处于按下状态」，异步延后一拍就会退化成无效调用。
 */
export async function startDraggingWindow(): Promise<void> {
  if (!hasHost()) return
  await currentWindow().startDragging()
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
  handler: (maximized: boolean, fullscreen: boolean) => void,
): Promise<() => void> {
  if (!hasHost()) return () => {}
  const win = currentWindow()
  const update = async () => {
    const [maximized, fullscreen] = await Promise.all([win.isMaximized(), win.isFullscreen()])
    handler(maximized, fullscreen)
  }
  const unResize = await win.onResized(update)
  await update()
  return unResize
}
