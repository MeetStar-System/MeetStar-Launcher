import { invokeCommand } from './ipc'

/** 启用状态为 null 的内置和已整合 DLC 只提供信息。 */
export interface GameOptions {
  revision: string
  items: {
    id: string
    name: string
    source: string
    category?: string
    iconPath?: string
    enabled: boolean | null
  }[]
}

/** 按修订提交全部可编辑项的选择。冲突时返回错误，由页面提示刷新。 */
export function gameOptions(
  game: string,
  change: { revision: string; enabled: string[] } | null = null,
): Promise<GameOptions> {
  return invokeCommand<GameOptions>('game_options', { game, change })
}
