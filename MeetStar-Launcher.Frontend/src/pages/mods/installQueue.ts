import { useState } from 'react'
import { steamSubscriptions, subscribeMod } from '../../api/mods'
import { workshopItemId } from './workshopItemId'

/** 只存会话内的选择，订阅和安装状态在操作时重新核对。 */
export interface Choice {
  id: string
  title: string
}
const selections = new Map<string, Choice[]>()

/** 提取草稿中本机缺失的 Steam 引用，保留首次出现的顺序。 */
export function missingChoices(
  ids: string[],
  installed: ReadonlyMap<string, { isAvailable: boolean; name: string }>,
): Choice[] {
  const result = new Map<string, Choice>()
  for (const key of ids) {
    if (!key.startsWith('steam:') || installed.get(key)?.isAvailable) continue
    const id = workshopItemId(key.slice(6))
    if (id && key === 'steam:' + id) result.set(id, { id, title: installed.get(key)?.name || key })
  }
  return [...result.values()]
}

/** 同一游戏的编辑器和浏览页交替挂载，选择随游戏保留至窗口关闭。 */
export function useInstallQueue(game: string) {
  const [items, setItems] = useState<Choice[]>(() => selections.get(game) ?? [])
  const [open, setOpen] = useState(false)
  function replace(next: Choice[]) {
    if (next.length) selections.set(game, next)
    else selections.delete(game)
    setItems(next)
  }
  function add(choices: Choice[]) {
    const merged = new Map(items.map((item) => [item.id, item]))
    for (const { id, title } of choices) if (!merged.has(id)) merged.set(id, { id, title })
    replace([...merged.values()])
  }
  function remove(id: string) {
    replace((selections.get(game) ?? []).filter((item) => item.id !== id))
  }
  return { items, open, setOpen, replace, add, remove }
}

/** 先核对当前账号，查询失败则中止。逐项失败交给清单展示，停止时保留未提交项。 */
export async function subscribeSelection(
  game: string,
  items: Choice[],
  callbacks: {
    stopped: () => boolean
    current: (id: string) => void
    complete: (id: string, ids: string[]) => void
    failed: (id: string, error: unknown) => void
  },
): Promise<void> {
  let ids = await steamSubscriptions(game)
  for (const { id } of items) {
    if (callbacks.stopped()) break
    callbacks.current(id)
    if (!ids.includes(id)) {
      try {
        ids = await subscribeMod(game, id)
      } catch (error) {
        callbacks.failed(id, error)
        continue
      }
    }
    callbacks.complete(id, ids)
  }
}
