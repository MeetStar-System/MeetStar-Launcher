import { BUS_TOPICS, onBusEvent } from './bus'
import { hasHost, invokeCommand } from './ipc'

interface FileChange {
  game: string
  catalog: boolean
  active: boolean
}
const interests = new Map<(change: FileChange) => void, Set<string>>()
let sync = Promise.resolve()
let unlisten: (() => void) | undefined
let retry: number | undefined
let watched = ''

function updateWatch(): void {
  if (!hasHost()) return
  window.clearTimeout(retry)
  // 串行提交完整关注集合，防止快速切页时旧的释放请求覆盖新页面。
  sync = sync
    .then(async () => {
      const games = [...new Set([...interests.values()].flatMap((set) => [...set]))].sort()
      const key = JSON.stringify(games)
      if (games.length && !unlisten) {
        unlisten = await onBusEvent<FileChange>(
          BUS_TOPICS.MODS_FILES,
          (change) => {
            for (const [handler, names] of interests) if (names.has(change.game)) handler(change)
          },
          true,
        )
      }
      if (key !== watched) {
        await invokeCommand('mods_watch', { games })
        watched = key
      }
      if (!games.length) {
        unlisten?.()
        unlisten = undefined
      }
    })
    .catch((error) => {
      console.warn('同步模组监听失败', error)
      window.clearTimeout(retry)
      retry = window.setTimeout(updateWatch, 5000)
    })
}

/** 合并多个页面对相同游戏的关注，最后一个页面离开时释放宿主监听。 */
export function watchModFiles(games: string[], handler: (change: FileChange) => void): () => void {
  interests.set(handler, new Set(games))
  updateWatch()
  return () => {
    interests.delete(handler)
    updateWatch()
  }
}
