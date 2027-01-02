import { notify } from '../../components/ui/toast'
import { useEffect, useState } from 'react'
import { onBusEvent, BUS_TOPICS } from '../../api/bus'
import { workshopTasks, cancelWorkshop, type WorkshopBatch } from '../../api/mods'
import {
  forgetModTask,
  installModTask,
  retryModTask,
  openModPage,
  type ModTask,
} from '../../api/mods'
import { useTaskLists } from './useTaskLists'
import { pause, resume, cancel, remove, type TaskSnapshot } from '../../api/downloader'
import { useLocale } from '../../i18n/react'
import Count from '../../components/ui/Count'
import Btn from '../../components/ui/Btn'
import SuccessMark from '../../components/ui/SuccessMark'
import ActionLabel from '../../components/ui/ActionLabel'
import Icon from '../../components/ui/Icon'
import IconButton from '../../components/ui/IconButton'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { revealEmpty, useLayoutMotion } from '../../motion'
import './DownloadsView.css'

import { cancelTask } from '../../api/launchTasks'
import type { useLaunchTasks } from '../../app/useLaunchTasks'
import { memoryMessage } from '../../memory'
interface Props {
  launches?: ReturnType<typeof useLaunchTasks>
  errorMessage: (error: unknown) => string
}

type TaskState =
  TaskSnapshot['state'] | 'installed' | 'ready' | 'external' | 'interrupted' | 'unavailable'

interface TaskRow {
  id: string
  title: string
  state: TaskState
  job?: ModTask
  transfer?: TaskSnapshot
}

function modTaskState(
  job: ModTask,
  transfer: TaskSnapshot | undefined,
  unavailable: boolean,
): TaskState {
  if (job.scanError) return 'unavailable'
  if (job.installedId) return 'installed'
  if (job.hasArchive) return 'ready'
  if (job.source !== 'direct') return 'external'
  if (job.error && transfer?.state === 'completed') return 'failed'
  if (transfer) return transfer.state
  if (job.error) return 'failed'
  return unavailable ? 'unavailable' : 'interrupted'
}

function taskGroup(state: TaskState): 'active' | 'pending' | 'completed' {
  if (state === 'queued' || state === 'running') return 'active'
  if (state === 'installed' || state === 'completed') return 'completed'
  return 'pending'
}

/** 统一显示下载引擎快照与模组任务；平台任务没有进度时显示等待状态。 */
export default function DownloadsView({ errorMessage, launches }: Props) {
  const { t, locale } = useLocale()
  const { jobs, downloads, jobsError, downloadError, refresh } = useTaskLists()
  const [error, setError] = useState<unknown>(null)
  const [batches, setBatches] = useState<WorkshopBatch[]>([])
  useEffect(() => {
    let disposed = false
    function receive(task: WorkshopBatch) {
      if (disposed) return
      setBatches((prev) => {
        const old = prev.find((row) => row.taskId === task.taskId)
        if (old && old.revision >= task.revision) return prev
        return [task, ...prev.filter((row) => row.taskId !== task.taskId)].slice(0, 50)
      })
    }
    const off = onBusEvent<WorkshopBatch>(BUS_TOPICS.WORKSHOP_CHANGED, receive, true)
    void off
      .then(() => workshopTasks())
      .then((rows) => rows.forEach(receive))
      .catch((reason) => {
        if (!disposed) setError(reason)
      })
    return () => {
      disposed = true
      void off.then(
        (stop) => stop(),
        () => {},
      )
    }
  }, [])
  const [pendingAction, setPendingAction] = useState<string | null>(null)
  const busy = pendingAction !== null
  const [manualRefresh, setManualRefresh] = useState(false)

  async function run(action: () => Promise<unknown>, key = 'other') {
    setPendingAction(key)
    setError(null)
    try {
      await action()
    } catch (failure) {
      setError(failure)
    } finally {
      await refresh()
      setPendingAction(null)
    }
  }

  const byId = new Map((downloads ?? []).map((download) => [download.taskId, download]))
  const tracked = new Set((jobs ?? []).map((job) => job.id))
  const groups: Record<ReturnType<typeof taskGroup>, TaskRow[]> = {
    active: [],
    pending: [],
    completed: [],
  }
  for (const job of jobs ?? []) {
    const transfer = byId.get(job.id)
    const state = modTaskState(job, transfer, downloadError !== null)
    groups[taskGroup(state)].push({
      id: job.id,
      title: job.localName || job.itemId || job.id,
      state,
      job,
      transfer,
    })
  }
  for (const transfer of downloads ?? []) {
    if (tracked.has(transfer.taskId)) continue
    groups[taskGroup(transfer.state)].push({
      id: transfer.taskId,
      title: transfer.targetPath.split(/[\\/]/).at(-1) || transfer.taskId,
      state: transfer.state,
      transfer,
    })
  }

  const percentFormat = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 1,
  })
  const byteFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })

  function formatBytes(bytes: number): string {
    const value = Math.max(0, bytes)
    if (value < 1024) return `${byteFormat.format(value)} B`
    if (value < 1024 ** 2) return `${byteFormat.format(value / 1024)} KiB`
    if (value < 1024 ** 3) return `${byteFormat.format(value / 1024 ** 2)} MiB`
    return `${byteFormat.format(value / 1024 ** 3)} GiB`
  }

  function controls(task: TaskSnapshot) {
    const params = { taskId: task.taskId }
    return (
      <>
        {['queued', 'running'].includes(task.state) && (
          <IconButton
            icon="player-pause"
            tooltipSide="top"
            label={t('downloads.pause')}
            disabled={busy}
            busy={pendingAction === 'pause:' + task.taskId}
            onClick={() => void run(() => pause(params), 'pause:' + task.taskId)}
          />
        )}
        {['paused', 'failed', 'cancelled'].includes(task.state) && (
          <IconButton
            icon="player-play-filled"
            tooltipSide="top"
            label={t('downloads.resume')}
            disabled={busy}
            busy={pendingAction === 'resume:' + task.taskId}
            onClick={() => void run(() => resume(params), 'resume:' + task.taskId)}
          />
        )}
        {['queued', 'running', 'paused'].includes(task.state) && (
          <IconButton
            icon="x"
            tooltipSide="top"
            label={t('common.cancel')}
            disabled={busy}
            danger
            busy={pendingAction === 'cancel:' + task.taskId}
            onClick={() => void run(() => cancel(params), 'cancel:' + task.taskId)}
          />
        )}
        {['completed', 'failed', 'cancelled'].includes(task.state) && (
          <IconButton
            icon="trash"
            tooltipSide="top"
            label={t('downloads.removeTransfer')}
            disabled={busy}
            danger
            busy={pendingAction === 'remove:' + task.taskId}
            onClick={() => void run(() => remove(params), 'remove:' + task.taskId)}
          />
        )}
      </>
    )
  }

  function progress(task: TaskSnapshot, title: string) {
    const percent =
      task.state === 'completed'
        ? 100
        : task.totalBytes > 0 && Number.isFinite(task.percent)
          ? Math.min(100, Math.max(0, task.percent))
          : undefined
    const size =
      task.totalBytes > 0
        ? t('downloads.transferSize', {
            transferred: formatBytes(task.downloadedBytes),
            total: formatBytes(task.totalBytes),
          })
        : formatBytes(task.downloadedBytes)
    return (
      <div className="task-progress" data-transfer={task.state}>
        <div className="task-progress-meta">
          <span>
            {size}
            {task.state === 'running' &&
              task.speedBps > 0 &&
              ` · ${t('downloads.transferSpeed', { speed: formatBytes(task.speedBps) })}`}
          </span>
          {percent === undefined ? (
            <span>{t('downloads.unknownProgress')}</span>
          ) : (
            <strong>
              <Count
                value={Math.round(percent * 10)}
                format={(value) => percentFormat.format(value / 1000)}
              />
            </strong>
          )}
        </div>
        <div
          className="task-progress-track"
          role="progressbar"
          aria-label={t('downloads.progress', { name: title })}
          aria-valuenow={percent}
        >
          {percent !== undefined && <span style={{ transform: `scaleX(${percent / 100})` }} />}
        </div>
      </div>
    )
  }

  const loading = jobs === null || downloads === null
  const layout = useLayoutMotion(!loading, '.task-card[data-layout-key]', Infinity, true)
  const launchRows = launches?.tasks.slice().reverse() ?? []
  const hasTasks =
    batches.length > 0 ||
    launchRows.length > 0 ||
    Object.values(groups).some((tasks) => tasks.length > 0)

  return (
    <div className="task-center" ref={layout}>
      <header className="task-center-heading">
        <h1 data-stage-layer="title" className="page-title">
          {t('downloads.title')}
        </h1>
        <IconButton
          stageTool
          icon="refresh"
          tooltipSide="top"
          label={t('downloads.refresh')}
          busy={manualRefresh}
          disabled={busy || manualRefresh}
          onClick={async () => {
            setManualRefresh(true)
            try {
              await launches?.refresh()
              if (await refresh()) notify(t('toast.tasksRefreshed'))
            } catch (reason) {
              setError(reason)
            } finally {
              setManualRefresh(false)
            }
          }}
        />
      </header>

      {error !== null && (
        <p className="task-center-error" role="alert">
          {errorMessage(error)}
        </p>
      )}
      {jobsError !== null && (
        <p className="task-center-error" role="alert">
          {errorMessage(jobsError)}
        </p>
      )}
      {downloadError !== null && (
        <p className="task-center-error" role="alert">
          {errorMessage(downloadError)}
        </p>
      )}

      {launches?.failed && (
        <p role="alert" className="task-center-error">
          {t('error.actionFailed')}
        </p>
      )}
      {batches.length > 0 && (
        <section className="task-section">
          <h2 className="task-section-heading">
            {t('workshop.batchTitle')}
            <Count value={batches.length} format={byteFormat.format} />
          </h2>
          <div className="task-list">
            {batches.map((task) => (
              <article className="task-card" key={task.taskId} data-layout-key={task.taskId}>
                <div className="task-card-icon">
                  <Icon name="brand-steam" size={21} />
                </div>
                <header className="task-card-heading">
                  <div className="task-card-title">
                    <h3>{task.game}</h3>
                    <span>
                      {task.completed} / {task.ids.length}
                    </span>
                  </div>
                  <span className="task-state">
                    <ActionLabel state={task.state}>
                      {t(
                        (
                          {
                            queued: 'workshop.batchQueued',
                            running: 'workshop.batchRunning',
                            waiting: 'workshop.batchWaiting',
                            done: 'workshop.batchDone',
                            failed: 'workshop.batchFailed',
                            cancelled: 'workshop.batchCancelled',
                            interrupted: 'workshop.batchInterrupted',
                          } as const
                        )[task.state],
                      )}
                    </ActionLabel>
                  </span>
                </header>
                {['queued', 'running', 'waiting', 'interrupted'].includes(task.state) && (
                  <div className="task-actions">
                    <Btn
                      disabled={busy}
                      onClick={() => void run(() => cancelWorkshop(task.taskId))}
                    >
                      {t('common.cancel')}
                    </Btn>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      {launchRows.length > 0 && (
        <section className="task-section">
          <h2 className="task-section-heading">
            {t('launchTask.title')}
            <Count value={launchRows.length} format={byteFormat.format} />
          </h2>
          <div className="task-list">
            {launchRows.map((task) => {
              const cancel = ['queued', 'checking', 'awaitingConfirmation', 'optimizing'].includes(
                task.stage,
              )
              const done = ['cancelled', 'failed', 'completed'].includes(task.stage)
              return (
                <article
                  key={task.id}
                  data-layout-key={'launch-' + task.id}
                  className="task-card"
                  data-group={
                    task.stage === 'completed' ? 'completed' : done ? 'pending' : 'active'
                  }
                >
                  <div className="task-symbol">
                    {task.stage === 'completed' ? (
                      <SuccessMark />
                    ) : (
                      <Icon name="device-gamepad-2" size={21} />
                    )}
                  </div>
                  <header className="task-card-heading">
                    <div className="task-card-title">
                      <h3>{task.name}</h3>
                      {(done || task.stage === 'running') && (
                        <span>
                          {t('launchTask.elapsed', {
                            ms: Math.max(0, task.updatedAt - task.startedAt),
                          })}
                        </span>
                      )}
                      {task.memory && <span>{memoryMessage(t, task.memory)}</span>}
                      {task.exitCode !== null && (
                        <span>{t('launchTask.code', { code: task.exitCode })}</span>
                      )}
                      {task.diagnosis && <span>{t(`launchTask.${task.diagnosis}`)}</span>}
                      {task.errorCode && <span>{task.errorCode}</span>}
                    </div>
                    <span className="task-state" data-state={task.stage}>
                      <ActionLabel state={task.stage}>{t(`launchTask.${task.stage}`)}</ActionLabel>
                    </span>
                  </header>
                  {cancel && (
                    <div className="task-actions">
                      <Btn
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            if (!(await cancelTask(task.id))) await launches?.refresh()
                          })
                        }
                      >
                        {t('common.cancel')}
                      </Btn>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      )}
      {loading ? (
        <SkeletonGroup handoff className="task-list" aria-busy="true" shapes={['block', 'block']} />
      ) : (
        <>
          {!hasTasks && jobsError === null && downloadError === null && (
            <p ref={revealEmpty} className="task-card task-center-empty">
              <Icon name="download" size={36} />
              <span>{t('downloads.empty')}</span>
            </p>
          )}
          {(Object.keys(groups) as (keyof typeof groups)[]).map((group) => {
            const rows = groups[group]
            if (rows.length === 0) return null
            return (
              <section className="task-section" key={group}>
                <h2 data-stage-layer="tools" className="task-section-heading">
                  {t(`downloads.group.${group}`)}
                  <Count value={rows.length} format={byteFormat.format} />
                </h2>
                <div className="task-list">
                  {rows.map(({ id, title, state, job, transfer }) => (
                    <article className="task-card" key={id} data-layout-key={id} data-group={group}>
                      <div className="task-symbol">
                        {group === 'completed' ? (
                          <SuccessMark />
                        ) : (
                          <Icon name={job ? 'puzzle' : 'download'} size={21} />
                        )}
                      </div>
                      <header className="task-card-heading">
                        <div className="task-card-title">
                          <h3>{title}</h3>
                          {job && (
                            <span>
                              {job.game} · {t(`downloads.source.${job.source}`)}
                            </span>
                          )}
                        </div>
                        <span className="task-state" data-state={state}>
                          <ActionLabel state={state}>{t(`downloads.state.${state}`)}</ActionLabel>
                        </span>
                      </header>
                      {transfer &&
                        group !== 'completed' &&
                        (transfer.state !== 'queued' || transfer.downloadedBytes > 0) &&
                        progress(transfer, title)}
                      {job?.scanError && <p className="task-center-error">{job.scanError}</p>}
                      {job?.error && <p className="task-center-error">{job.error}</p>}
                      {transfer?.message && transfer.message !== job?.error && (
                        <p className="task-center-error">{transfer.message}</p>
                      )}
                      <div className="task-actions">
                        {transfer && controls(transfer)}
                        {job && (
                          <>
                            {job.source !== 'direct' && (
                              <Btn
                                size="sm"
                                disabled={busy}
                                onClick={() =>
                                  void run(() =>
                                    openModPage(
                                      job.game,
                                      job.source as 'steam' | 'paradox',
                                      job.itemId,
                                    ),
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
                                aria-busy={pendingAction === 'install:' + job.id}
                                onClick={() =>
                                  void run(() => installModTask(job.id), 'install:' + job.id)
                                }
                              >
                                <ActionLabel
                                  state={pendingAction === 'install:' + job.id ? 'busy' : 'idle'}
                                  busy={pendingAction === 'install:' + job.id}
                                >
                                  {t('downloads.install')}
                                </ActionLabel>
                              </Btn>
                            )}
                            {job.source === 'direct' &&
                              !job.hasArchive &&
                              !job.installedId &&
                              !transfer && (
                                <Btn
                                  size="sm"
                                  disabled={busy || downloadError !== null}
                                  aria-busy={pendingAction === 'retry:' + job.id}
                                  onClick={() =>
                                    void run(() => retryModTask(job.id), 'retry:' + job.id)
                                  }
                                >
                                  <ActionLabel
                                    state={pendingAction === 'retry:' + job.id ? 'busy' : 'idle'}
                                    busy={pendingAction === 'retry:' + job.id}
                                  >
                                    {t('downloads.restart')}
                                  </ActionLabel>
                                </Btn>
                              )}
                            <Btn
                              size="sm"
                              variant="ghost"
                              disabled={
                                busy ||
                                (!!transfer &&
                                  ['queued', 'running', 'paused'].includes(transfer.state))
                              }
                              onClick={() => void run(() => forgetModTask(job.id))}
                            >
                              {t('downloads.forget')}
                            </Btn>
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
