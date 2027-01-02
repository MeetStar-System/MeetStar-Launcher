import { useState } from 'react'
import type { WorkshopSearch } from '../../api/mods'

const defaults: WorkshopSearch = { query: '', sort: 'popular', tag: '', page: 1 }
const positions = new Map<string, number>()

function read(game: string, tab: string): unknown {
  try {
    return JSON.parse(localStorage.getItem('mods.' + tab + '.' + game) ?? 'null')
  } catch (error) {
    console.warn('模组筛选读取失败', error)
    return null
  }
}
function save(game: string, tab: string, value: unknown) {
  try {
    localStorage.setItem('mods.' + tab + '.' + game, JSON.stringify(value))
  } catch (error) {
    console.warn('模组筛选保存失败', error)
  }
}

/** 本机清单与整合包编辑器分开记忆筛选条件，损坏时使用默认值。 */
export function useModFilter(
  game: string,
  field: 'query' | 'source' | 'editor',
): [string, (value: string) => void] {
  const [value, setValue] = useState(() => {
    const raw = read(game, field)
    return typeof raw === 'string' &&
      (field !== 'source' ||
        ['steam', 'paradox', 'local', 'match', 'mismatch', 'unknown'].includes(raw))
      ? raw
      : ''
  })
  return [
    value,
    (next) => {
      setValue(next)
      save(game, field, next)
    },
  ]
}

/** 仅保存已提交的查询，页码与字节长度遵守工坊接口约束。 */
export function workshopFilters(game: string): WorkshopSearch {
  const raw = read(game, 'workshop') as Partial<WorkshopSearch> | null
  if (
    !raw ||
    typeof raw.query !== 'string' ||
    typeof raw.tag !== 'string' ||
    typeof raw.page !== 'number' ||
    !Number.isInteger(raw.page) ||
    raw.page < 1 ||
    raw.page > 1000 ||
    (raw.sort !== 'popular' && raw.sort !== 'recent' && raw.sort !== 'relevant') ||
    new TextEncoder().encode(raw.query).length > 128 ||
    new TextEncoder().encode(raw.tag).length > 64
  )
    return defaults
  return { query: raw.query, tag: raw.tag, sort: raw.sort, page: raw.page }
}

/** 新检索从顶部开始，返回原游戏时恢复会话内的滚动位置。 */
export function rememberWorkshop(game: string, request: WorkshopSearch): void {
  save(game, 'workshop', request)
  positions.delete(game)
}

/** 工坊网格固定封面比例，图片异步加载不改变行高。 */
export function workshopScroll(game: string, top?: number): number {
  if (top !== undefined) positions.set(game, top)
  return positions.get(game) ?? 0
}
