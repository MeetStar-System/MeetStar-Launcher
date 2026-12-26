import type { PackPreview } from '../../api/mods'

/** 取旧位置的最长递增子序列，头部插入和移除不会让后续条目全部显示移动。 */
export function packDiff({ current, candidate, locks }: PackPreview): {
  added: string[]
  removed: string[]
  moved: string[]
  changed: string[]
  lockChanged: boolean
} {
  const old = new Map(current.pack.modIds.map((id, i) => [id, i]))
  const next = new Set(candidate.modIds)
  const common = candidate.modIds.filter((id) => old.has(id))
  const tails: number[] = []
  const previous: number[] = []
  for (const [i, id] of common.entries()) {
    let left = 0
    let right = tails.length
    while (left < right) {
      const middle = Math.floor((left + right) / 2)
      if (old.get(common[tails[middle]])! < old.get(id)!) left = middle + 1
      else right = middle
    }
    previous[i] = tails[left - 1] ?? -1
    tails[left] = i
  }
  const stationary = new Set<string>()
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]) stationary.add(common[i])
  return {
    added: candidate.modIds.filter((id) => !old.has(id)),
    removed: current.pack.modIds.filter((id) => !next.has(id)),
    moved: common.filter((id) => !stationary.has(id)),
    changed: common.filter((id) => current.locks && locks && current.locks[id] !== locks[id]),
    lockChanged: !!current.locks !== !!locks,
  }
}
