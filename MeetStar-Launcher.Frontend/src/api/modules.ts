import { invokeCommand, hasHost } from './ipc'

/**
 * 可选功能模块表（modules.list）。
 *
 * 宿主内核只内置应用管理与窗口能力；账户这类能力由私有子模块提供，
 * 启动时把自己注册进分发器，模块标识因此出现在这里。
 * 前端先问模块表再决定是否渲染对应界面，子模块缺席时只是少一块 UI，不会抛错。
 */

/** 账户模块标识（私有子模块 MeetStar-Launcher.Accounts 注册） */
export const MODULE_ACCOUNTS = 'accounts'

/** 下载器模块标识（私有子模块 MeetStar-Launcher.Downloader 注册） */
export const MODULE_DOWNLOADER = 'downloader'

export async function listModules(): Promise<string[]> {
  if (!hasHost()) return []

  try {
    const modules = await invokeCommand<string[]>('modules_list')
    return Array.isArray(modules) ? modules : []
  } catch (error) {
    // 宿主缺少该通道（旧版本）时按“无模块”处理，各功能自行回退到内置提示
    console.warn('读取模块列表失败', error)
    return []
  }
}

/** 判断模块是否可用；浏览器预览（无宿主）一律按可用处理，便于单独调试界面 */
export async function isModuleAvailable(id: string): Promise<boolean> {
  if (!hasHost()) return true
  return (await listModules()).includes(id)
}
