import { useEffect, useRef, useState } from 'react'
import {
  addModTask,
  forgetModTask,
  installModTask,
  retryModTask,
  listModTasks,
  openModPage,
  type ModTask,
} from '../../api/mods'
import { list, pause, resume, cancel, remove, type TaskSnapshot } from '../../api/downloader'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import '../mods/ModsView.css'

interface Props {
  games: string[]
  errorMessage: (error: unknown) => string
}

/** 统一显示下载引擎快照与模组任务；平台任务没有进度时显示等待状态。 */
export default function DownloadsView({ games, errorMessage }: Props) {
  const { t } = useLocale()
  const [jobs, setJobs] = useState<ModTask[] | null>(null)
  const [downloads, setDownloads] = useState<TaskSnapshot[] | null>(null)
  const [downloadError, setDownloadError] = useState<unknown>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [game, setGame] = useState(games[0] ?? '')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const refreshing = useRef(false)

  async function refresh() {
    if (refreshing.current) return
    refreshing.current = true
    try {
      setJobs(await listModTasks())
    } catch (failure) {
      // 错误也落空数组：骨架只在「首次拉取未结束」时展示，失败由提示条接管画面
      setJobs([])
      setError(failure)
    }
    try {
      setDownloads(await list())
      setDownloadError(null)
    } catch (failure) {
      setDownloads([])
      setDownloadError(failure)
    } finally {
      refreshing.current = false
    }
  }
  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 1500)
    return () => window.clearInterval(timer)
  }, [])

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError(failure)
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  const byId = new Map((downloads ?? []).map((download) => [download.taskId, download]))
  const tracked = new Set((jobs ?? []).map((job) => job.id))

  function controls(task: TaskSnapshot) {
    const params = { taskId: task.taskId }
    return (
      <div className="mods-actions">
        {['queued', 'running'].includes(task.state) && (
          <Btn size="sm" disabled={busy} onClick={() => void run(() => pause(params))}>
            {t('downloads.pause')}
          </Btn>
        )}
        {['paused', 'failed', 'cancelled'].includes(task.state) && (
          <Btn size="sm" disabled={busy} onClick={() => void run(() => resume(params))}>
            {t('downloads.resume')}
          </Btn>
        )}
        {['queued', 'running', 'paused'].includes(task.state) && (
          <Btn size="sm" disabled={busy} onClick={() => void run(() => cancel(params))}>
            {t('common.cancel')}
          </Btn>
        )}
        {['completed', 'failed', 'cancelled'].includes(task.state) && (
          <Btn size="sm" disabled={busy} onClick={() => void run(() => remove(params))}>
            {t('downloads.removeTransfer')}
          </Btn>
        )}
      </div>
    )
  }

  function progress(task: TaskSnapshot) {
    return (
      <>
        <progress max={100} value={Number.isFinite(task.percent) ? task.percent : 0} />
        <span className="mods-subtitle">
          {(task.downloadedBytes / 1048576).toFixed(1)} / {(task.totalBytes / 1048576).toFixed(1)}{' '}
          MiB · {(task.speedBps / 1048576).toFixed(2)} MiB/s
        </span>
        {task.message && <span role="alert">{task.message}</span>}
      </>
    )
  }

  return (
    <section className="mods-view">
      <header className="mods-heading">
        <h1 className="page-title">{t('downloads.title')}</h1>
        <Btn className="mods-refresh" disabled={busy} onClick={() => void refresh()}>
          {t('mods.refresh')}
        </Btn>
      </header>
      {error !== null && (
        <div className="mods-notice" role="alert">
          {errorMessage(error)}
        </div>
      )}
      {downloadError !== null && <div className="mods-notice">{errorMessage(downloadError)}</div>}
      <div className="mods-panel mods-sources">
        <h2>{t('downloads.direct')}</h2>
        <div className="mods-actions">
          <select
            aria-label={t('downloads.game')}
            value={game}
            onChange={(event) => setGame(event.target.value)}
          >
            {games.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
          <input
            className="mods-source-input"
            aria-label={t('downloads.name')}
            placeholder={t('downloads.name')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <input
            className="mods-source-input"
            aria-label={t('downloads.url')}
            placeholder={t('downloads.url')}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <Btn
            disabled={busy || !game || !name.trim() || !url.trim() || downloadError !== null}
            onClick={() =>
              void run(async () => {
                await addModTask(game, 'direct', '', name.trim(), url.trim())
                setUrl('')
                setName('')
              })
            }
          >
            {t('downloads.enqueue')}
          </Btn>
        </div>
      </div>
      {jobs === null || downloads === null ? (
        // 首次拉取未结束：按任务卡片结构铺占位，与加载后的真实卡片不跳版
        <div className="downloads-list" aria-busy="true">
          <SkeletonGroup shapes={['block', 'block']} />
        </div>
      ) : (
        <>
          {!jobs.length && !downloads.length && (
            <p className="mods-subtitle">{t('downloads.empty')}</p>
          )}
          <div className="downloads-list">
            {jobs.map((job) => {
              const task = byId.get(job.id)
              const state = job.installedId
                ? 'installed'
                : job.hasArchive
                  ? 'ready'
                  : job.source !== 'direct'
                    ? 'external'
                    : task
                      ? task.state
                      : job.error
                        ? 'failed'
                        : 'interrupted'
              return (
                <article className="mods-panel downloads-card" key={job.id}>
                  <strong>{job.localName || `${job.source}:${job.itemId}`}</strong>
                  <span className="mods-subtitle">
                    {job.game} · {t(`downloads.state.${state}`)}
                  </span>
                  {job.error && <p role="alert">{job.error}</p>}
                  {task && progress(task)}
                  {task && controls(task)}
                  <div className="mods-actions">
                    {job.source !== 'direct' && (
                      <Btn
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            openModPage(job.game, job.source as 'steam' | 'paradox', job.itemId),
                          )
                        }
                      >
                        {t('mods.openPage')}
                      </Btn>
                    )}
                    {job.hasArchive && !job.installedId && (
                      <Btn
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void run(() => installModTask(job.id))}
                      >
                        {t('downloads.install')}
                      </Btn>
                    )}
                    {job.source === 'direct' && !job.hasArchive && !job.installedId && !task && (
                      <Btn
                        size="sm"
                        disabled={busy || downloadError !== null}
                        onClick={() => void run(() => retryModTask(job.id))}
                      >
                        {t('downloads.restart')}
                      </Btn>
                    )}
                    <Btn
                      size="sm"
                      disabled={
                        busy || (!!task && ['queued', 'running', 'paused'].includes(task.state))
                      }
                      onClick={() => void run(() => forgetModTask(job.id))}
                    >
                      {t('downloads.forget')}
                    </Btn>
                  </div>
                </article>
              )
            })}
            {downloads
              .filter((task) => !tracked.has(task.taskId))
              .map((task) => (
                <article className="mods-panel downloads-card" key={task.taskId}>
                  <strong>{task.targetPath.split(/[\\/]/).at(-1)}</strong>
                  <span className="mods-subtitle">{t(`downloads.state.${task.state}`)}</span>
                  {progress(task)}
                  {controls(task)}
                </article>
              ))}
          </div>
        </>
      )}
    </section>
  )
}
