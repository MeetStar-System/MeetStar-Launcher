import { readActiveMods, removeMod, toggleActiveMod } from '../../api/mods'

/** 顺序写入，每次使用上一次写入后读取的启用清单。失败时停止，交由页面重新扫描。 */
export async function batchMods(
  game: string,
  targets: string[],
  known: string[],
  action: 'enable' | 'disable' | 'remove',
  keepLocal: boolean,
  done: (id: string, subscriptions: string[] | null) => void,
): Promise<void> {
  let references = known
  let current = await readActiveMods(game)

  if (
    !current ||
    JSON.stringify(references) !== JSON.stringify(current.entries.map((entry) => entry.reference))
  )
    throw new Error('GAME_SETTINGS_CHANGED:')
  for (const id of new Set(targets)) {
    const index = current.entries.findIndex((entry) => entry.id === id)
    let subscriptions: string[] | null = null
    if (action === 'remove') subscriptions = await removeMod(game, id, references, keepLocal)
    else if (action === 'enable' && index < 0)
      await toggleActiveMod(game, references, { enableId: id })
    else if (action === 'disable' && index >= 0)
      await toggleActiveMod(game, references, { disableIndex: index })
    done(id, subscriptions)
    current = await readActiveMods(game)
    if (!current) throw new Error('GAME_SETTINGS_CHANGED:')
    references = current.entries.map((entry) => entry.reference)
  }
}
