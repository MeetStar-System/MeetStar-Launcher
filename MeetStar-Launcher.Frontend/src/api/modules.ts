import { invokeCommand, hasHost } from './ipc'

/** 账户模块标识。宿主具备协议配置时报告此标识。 */
export const MODULE_ACCOUNTS = 'accounts'

/** 下载器模块标识。宿主启用下载器时报告此标识。 */
export const MODULE_DOWNLOADER = 'downloader'

/** 查询宿主可用的模块。浏览器预览没有宿主，返回空数组。 */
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
