import { useEffect, useEffectEvent, useImperativeHandle, useState } from 'react'
import Icon from '../../components/ui/Icon'
import Checkbox from '../../components/ui/Checkbox'
import {
  batchSaves,
  type SaveBatchOperation,
  gameSaves,
  type ResumeSave,
  type SaveFile,
  type SaveLibrary,
} from '../../api/gameSaves'
import { IpcError } from '../../api/ipc'
import IconButton from '../../components/ui/IconButton'
import Btn from '../../components/ui/Btn'
import ModalDialog from '../../components/ui/ModalDialog'
import Segmented from '../../components/ui/Segmented'
import { playEnter, useChangeTween, useEnter, useLayoutMotion } from '../../motion'
import Input from '../../components/ui/Input'
import Select from '../../components/ui/Select'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { notify } from '../../components/ui/toast'
import { useLocale } from '../../i18n/react'
import { errorCodeToKey } from '../../i18n/errorKeys'
import type { PreferencesHandle } from './GamePreferencesView'
import './GamePreferencesView.css'
import './GameSavesView.css'

interface Props {
  ref?: React.Ref<PreferencesHandle>
  name: string
  running: boolean
  resume?: ResumeSave
  onResume?: (save: ResumeSave) => void
  onBack: () => void
}

/** 游戏存档与独立备份的列表。读取文件名后再加载存档头部。 */
export default function GameSavesView({ ref, name, running, resume, onResume, onBack }: Props) {
  const { locale, t } = useLocale()
  const [data, setData] = useState<SaveLibrary | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useImperativeHandle(ref, () => ({ confirmLeave: () => !busy }), [busy])
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('recent')
  const [source, setSource] = useState<'local' | 'cloud' | 'backups'>('local')
  const showBackups = source === 'backups'
  const cloud = source === 'cloud'
  const [filter, setFilter] = useState('all')
  const [edit, setEdit] = useState<{
    kind: 'rename' | 'duplicate' | 'delete'
    file: string
    revision: string
    stem: string
  }>()
  const [stem, setStem] = useState('')
  const [batch, setBatch] = useState(false)
  const [marked, setMarked] = useState(new Set<string>())
  const [failures, setFailures] = useState<{ file: string; code: string }[]>([])
  const [pending, setPending] = useState<SaveFile[]>([])
  function clearSelection() {
    setMarked(new Set())
    setFailures([])
  }
  function toggle(file: SaveFile) {
    setMarked((previous) => {
      const next = new Set(previous)
      if (!next.delete(file.revision)) next.add(file.revision)
      return next
    })
  }
  const [selectedName, setSelectedName] = useState('')
  const [refresh, setRefresh] = useState({ manual: false })
  const [refreshing, setRefreshing] = useState(false)
  function refreshList() {
    clearSelection()
    setBusy(true)
    setRefreshing(true)
    setRefresh({ manual: true })
  }
  const finishRefresh = useEffectEvent((files: SaveLibrary | null, failure?: string) => {
    const problem =
      failure ||
      (!files
        ? 'saves.unavailable'
        : cloud && files.cloudStatus === 'error'
          ? 'saves.cloudError'
          : undefined)
    setRefreshing(false)
    setBusy(false)
    notify(t(problem || 'saves.refreshed'), { tone: problem ? 'error' : 'success' })
  })

  useEffect(() => {
    let current = true
    void gameSaves(name, { kind: refresh.manual ? 'details' : 'list' }).then(
      (files) => {
        if (!current) return
        setData(files)
        setLoaded(true)
        setError('')
        if (refresh.manual) {
          finishRefresh(files)
          return
        }
        if (files && (files.files.length || files.cloud?.length)) {
          void gameSaves(name, { kind: 'details' }).then(
            (details) => {
              if (current && details) setData(details)
            },
            () => {
              if (current) setError('saves.detailsFailed')
            },
          )
        }
      },
      (reason: unknown) => {
        if (!current) return
        setLoaded(true)
        setError(errorKey(reason))
        if (refresh.manual) finishRefresh(null, errorKey(reason))
      },
    )
    return () => {
      current = false
    }
  }, [name, refresh])

  function errorKey(reason: unknown): string {
    return (reason instanceof IpcError && errorCodeToKey(reason.code)) || 'error.actionFailed'
  }

  async function perform(action: Parameters<typeof gameSaves>[1], success?: string): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      const updated = await gameSaves(name, action)
      if (updated) {
        setData(updated)
        if (action.kind === 'rename' || action.kind === 'duplicate') {
          const folder = action.file.slice(0, action.file.lastIndexOf('/') + 1)
          const extension = action.file.slice(action.file.lastIndexOf('.')).toLowerCase()
          setSelectedName(folder + action.stem + extension)
          setQuery('')
          setFilter('all')
        }
        if (success) notify(t(success))
      }
      setEdit(undefined)
      setError('')
      setRefresh({ manual: false })
    } catch (reason) {
      const key = errorKey(reason)
      setError(key)
      notify(t(key), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  async function runBatch(operation: SaveBatchOperation, targets: SaveFile[]) {
    if (busy || !targets.length) return
    setBusy(true)
    setError('')
    try {
      const result = await batchSaves(name, operation, targets)
      if (!result) return
      setPending([])
      const failed = new Set(result.failures.map((item) => item.file))
      setMarked(
        new Set(targets.filter((file) => failed.has(file.name)).map((file) => file.revision)),
      )
      setFailures(result.failures)
      const message = t(failed.size ? 'saves.partial' : 'saves.batchDone', {
        count: result.succeeded,
        failed: failed.size,
      })
      notify(message, { tone: failed.size ? 'error' : 'success' })
      if (!batch && failed.size) setError(errorCodeToKey(result.failures[0].code) ?? 'error.saveIo')
      if (result.succeeded) setRefresh({ manual: false })
    } catch (reason) {
      setPending([])
      setError(errorKey(reason))
      notify(t(errorKey(reason)), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  function isResume(file: SaveFile): boolean {
    return (
      source === 'local' &&
      !data?.isCustom &&
      file.name === resume?.name &&
      file.revision === resume?.revision
    )
  }
  function title(file: SaveFile): string {
    return (isResume(file) && resume?.title.trim()) || file.name
  }
  function saveIcon(file: SaveFile): string {
    if (isResume(file)) return 'history'
    return showBackups ? 'copy' : 'device-floppy'
  }
  const files = (cloud ? data?.cloud : showBackups ? data?.backups : data?.files) ?? []
  const term = query.trim().toLocaleLowerCase()
  const visible = files.filter(
    (file) =>
      (filter === 'all' || (file.saveType ?? 'unknown') === filter) &&
      [title(file), file.name, file.country, file.date, file.version].some((value) =>
        value?.toLocaleLowerCase().includes(term),
      ),
  )
  if (sort === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, locale))
  if (sort === 'size') visible.sort((a, b) => b.bytes - a.bytes)
  function emptyMessage(): string {
    if (cloud && data?.cloudStatus !== 'ready') {
      return data?.cloudStatus === 'error' ? 'saves.cloudError' : 'saves.cloudUnknown'
    }
    if (term || filter !== 'all') return 'saves.noResults'
    if (cloud) return 'saves.cloudEmpty'
    return showBackups ? 'saves.noBackups' : 'saves.empty'
  }
  const checked = visible.filter((file) => marked.has(file.revision))
  const primary = cloud ? 'copyCloud' : showBackups ? 'restore' : 'backup'
  const exportOperation = cloud ? 'exportCloud' : showBackups ? 'exportBackup' : 'exportLocal'
  const selected = visible.find((file) => file.name === selectedName) ?? visible[0]
  const panel = useEnter<HTMLElement>('page')
  const content = useChangeTween<HTMLDivElement>(source, (el) => playEnter(el, 'page'))
  const detail = useChangeTween<HTMLElement>(selectedName, (el) =>
    selectedName ? playEnter(el, 'rise') : null,
  )
  const list = useLayoutMotion(!!selected, '.save-marker')
  const target = selected && { file: selected.name, revision: selected.revision }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  function size(bytes: number): string {
    const scale = bytes >= 1_000_000 ? 2 : bytes >= 1000 ? 1 : 0
    return (bytes / 1000 ** scale).toLocaleString(locale, {
      style: 'unit',
      unit: ['byte', 'kilobyte', 'megabyte'][scale],
      maximumFractionDigits: 2,
    })
  }

  return (
    <section ref={panel} className="game-preferences game-saves">
      <div className="preferences-heading">
        <IconButton
          label={t('gamePreferences.back')}
          icon="chevron-left"
          disabled={busy}
          onClick={onBack}
        />
        <h1 className="page-title">{t('saves.title')}</h1>
        {data && (
          <div className="saves-filter saves-actions">
            <Btn
              aria-pressed={batch}
              disabled={busy}
              onClick={() => {
                clearSelection()
                setBatch(!batch)
              }}
            >
              {t(batch ? 'saves.finish' : 'saves.batch')}
            </Btn>
            <IconButton
              icon="refresh"
              busy={refreshing}
              label={t('saves.refresh')}
              disabled={busy}
              onClick={refreshList}
            />
            <Btn
              variant="primary"
              disabled={busy || running || batch}
              onClick={() => void perform({ kind: 'import' }, 'saves.imported')}
            >
              <Icon name="file-import" size={17} />
              {t('saves.import')}
            </Btn>
          </div>
        )}
      </div>
      <div className="saves-workspace">
        {data && (
          <>
            <div className="saves-toolbar">
              <Segmented<typeof source>
                variant="tabs"
                label={t('saves.title')}
                value={source}
                disabled={busy}
                options={[
                  {
                    value: 'local',
                    label: t('saves.local'),
                    icon: 'device-floppy',
                    count: data.files.length,
                  },
                  {
                    value: 'cloud',
                    label: t('saves.cloud'),
                    icon: 'cloud',
                    count: data.cloudStatus === 'ready' ? (data.cloud?.length ?? 0) : undefined,
                  },
                  {
                    value: 'backups',
                    label: t('saves.backups'),
                    icon: 'history',
                    count: data.backups.length,
                  },
                ]}
                onChange={(value) => {
                  if (busy || source === value) return
                  clearSelection()
                  setSource(value)
                  setFilter('all')
                  setSelectedName('')
                  setQuery('')
                }}
              />
              <div className="saves-filter saves-query">
                <Input
                  type="search"
                  aria-label={t('saves.search')}
                  placeholder={t('saves.search')}
                  value={query}
                  disabled={busy}
                  onChange={(event) => {
                    clearSelection()
                    setQuery(event.currentTarget.value)
                  }}
                />
                <Select
                  label={t('saves.type')}
                  filterIcon="adjustments-horizontal"
                  value={filter === 'all' ? '' : filter}
                  disabled={busy}
                  onChange={(value) => {
                    clearSelection()
                    setFilter(value || 'all')
                  }}
                  options={['all', 'manual', 'auto', 'unknown'].map((value) => ({
                    value: value === 'all' ? '' : value,
                    label: t('saves.' + value),
                  }))}
                />
                <Select
                  label={t('saves.sort')}
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: 'recent', label: t('saves.recent') },
                    { value: 'name', label: t('saves.byName') },
                    { value: 'size', label: t('saves.bySize') },
                  ]}
                />
              </div>
            </div>
            <div ref={content} className="saves-content">
              {batch && failures.length > 0 && (
                <ul className="save-selection" role="alert">
                  {failures.map((item) => (
                    <li key={item.file}>
                      {item.file} · {t(errorCodeToKey(item.code) ?? 'error.saveIo')}
                    </li>
                  ))}
                </ul>
              )}
              {error && <p role="alert">{t(error)}</p>}
              {cloud && data.cloudStatus === 'ready' && <p>{t('saves.cloudHint')}</p>}
              {showBackups && <p>{t('saves.restoreHint')}</p>}
              {running && <p>{t('saves.running')}</p>}
              {selected && target ? (
                <div className="saves-browser">
                  <div className="saves-list" ref={list}>
                    <ul key={source}>
                      {visible.map((file) => (
                        <li key={file.name} className={batch ? 'saves-check-row' : undefined}>
                          {batch && (
                            <Checkbox
                              aria-label={file.name}
                              checked={marked.has(file.revision)}
                              disabled={busy}
                              onChange={() => toggle(file)}
                            />
                          )}
                          <Btn
                            className="saves-entry"
                            variant="ghost"
                            disabled={batch && busy}
                            aria-pressed={batch ? marked.has(file.revision) : file === selected}
                            onClick={() => (batch ? toggle(file) : setSelectedName(file.name))}
                          >
                            {!batch && file === selected && (
                              <span
                                className="save-marker"
                                data-layout-key="selection"
                                aria-hidden="true"
                              />
                            )}
                            <span className="save-symbol">
                              <Icon name={saveIcon(file)} size={20} />
                            </span>
                            <span className="save-summary">
                              <strong title={title(file)}>{title(file)}</strong>
                              <small>
                                {isResume(file)
                                  ? t('saves.campaign')
                                  : [file.country, file.date].filter(Boolean).join(' · ')}
                              </small>
                              <small>
                                {[
                                  t('saves.' + (file.saveType ?? 'unknown')),
                                  file.modifiedAt ? date.format(file.modifiedAt) : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            </span>
                          </Btn>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {batch ? (
                    <article className="saves-detail">
                      <header className="save-heading">
                        <strong aria-live="polite">
                          {t('saves.selected', { count: checked.length })}
                        </strong>
                        <Btn
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            setMarked(
                              checked.length === visible.length
                                ? new Set()
                                : new Set(visible.map((file) => file.revision)),
                            )
                          }
                        >
                          {t(checked.length === visible.length ? 'saves.clear' : 'saves.selectAll')}
                        </Btn>
                      </header>
                      <div className="saves-filter">
                        <Btn
                          variant="primary"
                          disabled={busy || !checked.length || (running && source !== 'local')}
                          onClick={() => void runBatch(primary, checked)}
                        >
                          {t('saves.' + primary)}
                        </Btn>
                        <Btn
                          disabled={busy || !checked.length}
                          onClick={() => void runBatch(exportOperation, checked)}
                        >
                          {t('saves.export')}
                        </Btn>
                        {!cloud && (
                          <Btn
                            variant="danger"
                            disabled={busy || !checked.length || (running && !showBackups)}
                            onClick={() => setPending(checked)}
                          >
                            {t(showBackups ? 'saves.recycle' : 'saves.delete')}
                          </Btn>
                        )}
                      </div>
                    </article>
                  ) : (
                    <article key={source} ref={detail} className="saves-detail" aria-live="polite">
                      <header className="save-heading">
                        <span className="save-symbol">
                          <Icon name={saveIcon(selected)} size={25} />
                        </span>
                        <strong>{title(selected)}</strong>
                        {source === 'local' && (
                          <div className="save-file-actions">
                            {(['rename', 'duplicate', 'delete'] as const).map((kind) => (
                              <IconButton
                                key={kind}
                                icon={
                                  { rename: 'pencil', duplicate: 'copy', delete: 'trash' }[kind]
                                }
                                label={t('saves.' + kind)}
                                tooltipSide="top"
                                danger={kind === 'delete'}
                                disabled={busy || running}

                                onClick={() => {
                                  const base = selected.name
                                    .split('/')
                                    .pop()!
                                    .replace(/\.[^.]+$/, '')
                                  setStem(kind === 'duplicate' ? base + ' (1)' : base)
                                  setError('')
                                  setEdit({ ...target, kind, stem: base })
                                }}
                              />
                            ))}
                          </div>
                        )}
                      </header>
                      <dl>
                        {[
                          [
                            t('saves.byName'),
                            title(selected) !== selected.name ? selected.name : null,
                          ],
                          [t('saves.type'), t('saves.' + (selected.saveType ?? 'unknown'))],
                          [t('saves.country'), selected.country],
                          [t('saves.gameDate'), selected.date],
                          [t('saves.version'), selected.version],
                          [
                            t(showBackups ? 'saves.backupTime' : 'saves.modified'),
                            selected.modifiedAt ? date.format(selected.modifiedAt) : null,
                          ],
                          [t('saves.bySize'), size(selected.bytes)],
                        ].map(
                          ([label, value]) =>
                            value && (
                              <div key={label}>
                                <dt>{label}</dt>
                                <dd className="selectable">{value}</dd>
                              </div>
                            ),
                        )}
                      </dl>
                      {isResume(selected) && resume && onResume && (
                        <Btn
                          disabled={running || busy}
                          variant="primary"
                          onClick={() => onResume(resume)}
                        >
                          <Icon name="player-play-filled" />
                          {t('saves.resume')}
                        </Btn>
                      )}
                      <div className="saves-filter">
                        {showBackups && (
                          <Btn disabled={busy} onClick={() => setPending([selected])}>
                            {t('saves.recycle')}
                          </Btn>
                        )}
                        <Btn
                          variant="default"
                          disabled={busy}
                          onClick={() =>
                            void perform({ ...target, kind: 'export', backup: showBackups, cloud })
                          }
                        >
                          <Icon name="file-export" />
                          {t('saves.export')}
                        </Btn>
                        {cloud ? (
                          <Btn
                            variant="primary"
                            disabled={busy || running}
                            onClick={() =>
                              void perform({ ...target, kind: 'copyCloud' }, 'saves.copied')
                            }
                          >
                            {t('saves.copyCloud')}
                          </Btn>
                        ) : showBackups ? (
                          <Btn
                            variant="primary"
                            disabled={busy || running}
                            onClick={() =>
                              void perform({ ...target, kind: 'restore' }, 'saves.restored')
                            }
                          >
                            {t('saves.restore')}
                          </Btn>
                        ) : (
                          <Btn
                            variant={isResume(selected) && onResume ? 'default' : 'primary'}
                            disabled={busy}
                            onClick={() =>
                              void perform({ ...target, kind: 'backup' }, 'saves.backedUp')
                            }
                          >
                            <Icon name="copy" />
                            {t('saves.backup')}
                          </Btn>
                        )}
                      </div>
                    </article>
                  )}
                </div>
              ) : (
                <div className="saves-empty" role="status">
                  <Icon name={term ? 'search' : showBackups ? 'copy' : 'device-floppy'} size={32} />
                  <p>{t(emptyMessage())}</p>
                </div>
              )}
            </div>
            <div className="saves-directory">
              <IconButton
                icon="folder"
                label={t('saves.open')}
                disabled={busy}
                onClick={() => void perform({ kind: 'open' })}
              />
              <p className="saves-path selectable">{data.directory}</p>
              <div className="saves-filter">
                <Btn
                  size="sm"
                  variant="ghost"
                  disabled={busy || batch}
                  onClick={() => void perform({ kind: 'chooseDirectory' })}
                >
                  {t('saves.choose')}
                </Btn>
                {data.isCustom && (
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={busy || batch}
                    onClick={() => void perform({ kind: 'resetDirectory' })}
                  >
                    {t('saves.reset')}
                  </Btn>
                )}
              </div>
            </div>
          </>
        )}
        {!loaded && <SkeletonGroup shapes={['line', 'line', 'line']} aria-busy="true" />}
        {loaded && !data && !error && <p>{t('saves.unavailable')}</p>}
        {!data && error && (
          <div className="saves-toolbar">
            <p role="alert">{t(error)}</p>
            <Btn size="sm" disabled={busy} onClick={refreshList}>
              {t('saves.refresh')}
            </Btn>
          </div>
        )}
      </div>
      <ModalDialog
        compact
        open={pending.length > 0}
        tone="danger"
        icon="trash"
        title={t(showBackups ? 'saves.batchRecycle' : 'saves.batchDelete', {
          count: pending.length,
        })}
        onClose={() => {
          if (!busy) setPending([])
        }}
        footer={
          <>
            <Btn data-dialog-cancel disabled={busy} onClick={() => setPending([])}>
              {t('common.cancel')}
            </Btn>
            <Btn
              variant="danger"
              disabled={busy || (!showBackups && running)}
              onClick={() => void runBatch(showBackups ? 'recycle' : 'delete', pending)}
            >
              {t(showBackups ? 'saves.recycle' : 'saves.delete')}
            </Btn>
          </>
        }
      >
        <p>{t(showBackups ? 'saves.recycleHint' : 'saves.deleteHint')}</p>
        <ul className="save-selection">
          {pending.map((file) => (
            <li key={file.name}>{file.name}</li>
          ))}
        </ul>
      </ModalDialog>
      <ModalDialog
        compact={edit?.kind === 'delete'}
        icon={edit?.kind === 'delete' ? 'trash' : 'pencil'}
        open={!!edit}
        title={edit ? t('saves.' + edit.kind) : ''}
        tone={edit?.kind === 'delete' ? 'danger' : 'default'}
        onClose={() => {
          if (!busy) {
            setEdit(undefined)
            setError('')
          }
        }}
        footer={
          <>
            <Btn
              data-dialog-cancel
              disabled={busy}
              onClick={() => {
                setEdit(undefined)
                setError('')
              }}
            >
              {t('common.cancel')}
            </Btn>
            <Btn
              variant={edit?.kind === 'delete' ? 'danger' : 'primary'}
              disabled={
                busy ||
                running ||
                !edit ||
                (edit.kind !== 'delete' && (!stem.trim() || stem.trim() === edit.stem))
              }
              onClick={() => {
                if (!edit) return
                const { kind, file, revision } = edit
                if (kind === 'delete') void perform({ kind, file, revision }, 'saves.deleted')
                else
                  void perform(
                    { kind, file, revision, stem: stem.trim() },
                    kind === 'rename' ? 'saves.renamed' : 'saves.copied',
                  )
              }}
            >
              {edit ? t('saves.' + edit.kind) : t('common.confirm')}
            </Btn>
          </>
        }
      >
        <p className="saves-path" title={edit?.file}>
          {edit?.file}
        </p>
        {edit?.kind === 'delete' ? (
          <p>{t('saves.deleteHint')}</p>
        ) : (
          <label>
            {t('saves.stem')}
            <Input value={stem} disabled={busy} onChange={(e) => setStem(e.currentTarget.value)} />
          </label>
        )}
        {error && <p role="alert">{t(error)}</p>}
      </ModalDialog>
    </section>
  )
}
