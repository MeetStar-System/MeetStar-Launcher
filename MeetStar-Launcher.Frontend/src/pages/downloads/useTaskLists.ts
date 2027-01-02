import { useEffect, useRef, useState } from 'react'
import { BUS_TOPICS, onBusEvent } from '../../api/bus'
import { watchModFiles } from '../../api/modFiles'
import { listModTasks, type ModTask } from '../../api/mods'
import {
  list,
  onDownloaderEvent,
  DOWNLOADER_EVENT_PROGRESS,
  DOWNLOADER_EVENT_STATE,
  DOWNLOADER_EVENT_COMPLETED,
  DOWNLOADER_EVENT_FAILED,
  type TaskSnapshot,
  type DownloaderProgressEvent,
} from '../../api/downloader'

// 同一来源串行读取，读取期间发生的变化只追加一次校准。
function reader<T>(
  load: () => Promise<T[]>,
  accept: (rows: T[]) => void,
  fail: (error: unknown) => void,
) {
  let pending: Promise<boolean> | undefined
  let dirty = false
  return () => {
    dirty = true
    pending ??= (async () => {
      let ok = false
      while (dirty) {
        dirty = false
        try {
          const rows = await load()
          if (!dirty) accept(rows)
          ok = true
        } catch (e) {
          if (!dirty) fail(e)
          ok = false
        }
      }
      pending = undefined
      return ok
    })()
    return pending
  }
}

interface TaskLists {
  jobs: ModTask[] | null
  downloads: TaskSnapshot[] | null
  jobsError: unknown
  downloadError: unknown
  refresh: () => Promise<boolean>
}

/** 任务中心只在事件、手动刷新和窗口恢复时补读，失败时保留上次列表。 */
export function useTaskLists(): TaskLists {
  const [jobs, setJobs] = useState<ModTask[] | null>(null)
  const [downloads, setDownloads] = useState<TaskSnapshot[] | null>(null)
  const [jobsError, setJobsError] = useState<unknown>(null)
  const [downloadError, setDownloadError] = useState<unknown>(null)
  const refresh = useRef<() => Promise<boolean>>(async () => false)
  useEffect(() => {
    let closed = false
    let timer: number | undefined
    let unwatch: (() => void) | undefined
    let gamesKey = ''
    let queuedJobs = false
    function invalidateJobs() {
      if (closed || document.hidden || queuedJobs) return
      queuedJobs = true
      queueMicrotask(() => {
        queuedJobs = false
        if (!closed && !document.hidden) void readJobs()
      })
    }
    const progress = new Map<string, DownloaderProgressEvent>()
    const off = new Set<() => void>()
    const readJobs = reader(
      listModTasks,
      (rows) => {
        if (closed) return
        setJobs(rows)
        setJobsError(null)
        const games = [
          ...new Set(rows.filter((row) => row.source !== 'direct').map((row) => row.game)),
        ].sort()
        const key = JSON.stringify(games)
        if (key !== gamesKey) {
          gamesKey = key
          unwatch?.()
          unwatch = games.length
            ? watchModFiles(games, (event) => {
                if (event.catalog) invalidateJobs()
              })
            : undefined
        }
      },
      (error) => {
        if (!closed) {
          setJobs((old) => old ?? [])
          setJobsError(error)
        }
      },
    )
    const readDownloads = reader(
      list,
      (rows) => {
        if (closed) return
        setDownloads(rows)
        setDownloadError(null)
      },
      (error) => {
        if (!closed) {
          setDownloads((old) => old ?? [])
          setDownloadError(error)
        }
      },
    )
    refresh.current = async () => (await Promise.all([readJobs(), readDownloads()])).every(Boolean)
    function reload() {
      if (!closed && !document.hidden) void refresh.current()
    }
    function flush() {
      timer = undefined
      const updates = new Map(progress)
      progress.clear()
      if (closed || document.hidden || !updates.size) return
      setDownloads(
        (rows) =>
          rows?.map((row) => {
            const next = updates.get(row.taskId)
            if (
              !next ||
              row.state !== 'running' ||
              next.state !== 'running' ||
              next.downloadedBytes < row.downloadedBytes
            )
              return row
            return { ...row, ...next }
          }) ?? null,
      )
    }
    function tick(event: DownloaderProgressEvent) {
      if (closed || document.hidden) return
      progress.set(event.taskId, event)
      timer ??= window.setTimeout(flush, 250)
    }
    function changed(event: { taskId: string }) {
      progress.delete(event.taskId)
      if (!closed && !document.hidden) void readDownloads()
    }
    async function subscribe(register: () => Promise<() => void>) {
      try {
        const remove = await register()
        if (closed) remove()
        else off.add(remove)
      } catch (error) {
        if (closed) return
        console.warn('任务事件订阅失败', error)
        const id = window.setTimeout(() => {
          retries.delete(id)
          if (!closed) void subscribe(register).then(reload)
        }, 5000)
        retries.add(id)
      }
    }
    const retries = new Set<number>()
    void Promise.all([
      subscribe(() => onBusEvent(BUS_TOPICS.MODTASKS_CHANGED, invalidateJobs, true)),
      subscribe(() => onDownloaderEvent(DOWNLOADER_EVENT_PROGRESS, tick)),
      ...[DOWNLOADER_EVENT_STATE, DOWNLOADER_EVENT_COMPLETED, DOWNLOADER_EVENT_FAILED].map(
        (topic) => subscribe(() => onDownloaderEvent(topic, changed)),
      ),
    ]).then(reload)
    document.addEventListener('visibilitychange', reload)
    return () => {
      closed = true
      document.removeEventListener('visibilitychange', reload)
      window.clearTimeout(timer)
      retries.forEach((id) => window.clearTimeout(id))
      off.forEach((remove) => remove())
      unwatch?.()
    }
  }, [])
  return { jobs, downloads, jobsError, downloadError, refresh: () => refresh.current() }
}
