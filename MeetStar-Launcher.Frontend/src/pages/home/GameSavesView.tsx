import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react'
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
import ActionLabel from '../../components/ui/ActionLabel'
import ModalDialog from '../../components/ui/ModalDialog'
import Segmented from '../../components/ui/Segmented'
import FloatingActionBar from '../../components/ui/FloatingActionBar'
import { anchorDrawer, revealEmpty, playDeleteMark, useGameTabMotion } from '../../motion'
import Input from '../../components/ui/Input'
import Select from '../../components/ui/Select'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { notify } from '../../components/ui/toast'
import { useLocale } from '../../i18n/react'
import { errorCodeToKey } from '../../i18n/errorKeys'
import type { PreferencesHandle } from './GamePreferencesView'
import './GamePreferencesView.css'
import '../../pages/account/AccountView.css'
import './GameSavesView.css'

function saveStem(name: string): string {
  return name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
}

interface Props {
  ref?: React.Ref<PreferencesHandle>
  name: string
  running: boolean
  launching?: boolean
  onLaunch?: () => void
  resume?: ResumeSave
  onResume?: (save: ResumeSave) => void
  onBack: () => void
}

/** 游戏存档与独立备份的列表。读取文件名后再加载存档头部。 */
export default function GameSavesView({
  ref,
  name,
  running,
  launching,
  onLaunch,
  resume,
  onResume,
  onBack,
}: Props) {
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
  const deleteMark = useRef<SVGSVGElement>(null)
  const batchDeleteMark = useRef<SVGSVGElement>(null)
  const editOrigin = useRef<HTMLButtonElement>(null)
  const deleteOrigin = useRef<HTMLButtonElement>(null)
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
        if (action.kind === 'delete') await playDeleteMark(deleteMark.current)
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
      if (
        (operation === 'delete' || operation === 'recycle') &&
        result.succeeded &&
        !result.failures.length
      ) {
        await playDeleteMark(batchDeleteMark.current)
      }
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
  const content = useGameTabMotion(data ? ['local', 'cloud', 'backups'].indexOf(source) : null)
  const target = selected && { file: selected.name, revision: selected.revision }
  const [detailOpen, setDetailOpen] = useState(false)
  // 行点击只切记录并展开详情；编辑对话框打开时收起，避免两层浮层叠加
  const drawer = useRef<HTMLElement>(null)
  function selectAndOpen(file: SaveFile, origin: HTMLElement) {
    anchorDrawer(drawer.current, origin)
    setSelectedName(file.name)
    if (!edit) setDetailOpen(true)
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  function size(bytes: number): string {
    const scale = bytes >= 1_000_000 ? 2 : bytes >= 1000 ? 1 : 0
    return (bytes / 1000 ** scale).toLocaleString(locale, {
      style: 'unit',
      unit: ['byte', 'kilobyte', 'megabyte'][scale],
      maximumFractionDigits: 2,
    })
  }

  const resetDirectoryButton = data?.isCustom && (
    <Btn
      size="sm"
      variant="ghost"
      disabled={busy || batch}
      onClick={() => void perform({ kind: 'resetDirectory' })}
    >
      {t('saves.reset')}
    </Btn>
  )

  return (
    <section className="game-preferences game-saves">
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
            <IconButton
              icon="folder"
              label={t('saves.open')}
              tooltipSide="top"
              disabled={busy}
              onClick={() => void perform({ kind: 'open' })}
            />
            <Btn
              disabled={busy || running || batch}
              onClick={() => void perform({ kind: 'import' }, 'saves.imported')}
            >
              <Icon name="file-import" size={17} />
              {t('saves.import')}
            </Btn>
            <Btn
              className="saves-launch"
              aria-busy={launching}
              variant="primary"
              disabled={!onLaunch || running || busy || batch || launching}
              onClick={onLaunch}
            >
              <ActionLabel
                state={running ? 'running' : launching ? 'launching' : 'idle'}
                busy={launching}
              >
                {!launching && <Icon name={running ? 'check' : 'player-play-filled'} />}
                {t(running ? 'home.running' : launching ? 'home.launching' : 'menu.launch')}
              </ActionLabel>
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
              {selected && target ? (
                <div className="saves-browser">
                  <div className="saves-list">
                    <ul key={source}>
                      {visible.map((file) => {
                        const fileTarget = { file: file.name, revision: file.revision }
                        return (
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
                              aria-pressed={batch ? marked.has(file.revision) : undefined}
                              onClick={(event) =>
                                batch ? toggle(file) : selectAndOpen(file, event.currentTarget)
                              }
                            >
                              <span className="save-symbol">
                                <Icon name={saveIcon(file)} size={20} />
                              </span>
                              <span className="save-summary">
                                <strong title={title(file)}>{title(file)}</strong>
                                <small>
                                  {[file.country, file.date].filter(Boolean).join(' · ')}
                                </small>
                                <small>
                                  {[
                                    t('saves.' + (file.saveType ?? 'unknown')),
                                    file.modifiedAt ? date.format(file.modifiedAt) : null,
                                    size(file.bytes),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </small>
                              </span>
                            </Btn>
                            {!batch && (
                              <div className="save-row-actions">
                                {isResume(file) && resume && (
                                  <IconButton
                                    className="save-continue"
                                    icon="player-play-filled"
                                    label={t('saves.resume')}
                                    tooltipSide="top"
                                    disabled={busy || running || !onResume}
                                    onClick={() => onResume?.(resume)}
                                  />
                                )}
                                {source === 'local' && (
                                  <IconButton
                                    icon="pencil"
                                    label={t('saves.rename')}
                                    tooltipSide="top"
                                    disabled={busy || running}
                                    onClick={(event) => {
                                      editOrigin.current = event.currentTarget
                                      const base = saveStem(file.name)
                                      setStem(base)
                                      setError('')
                                      setEdit({ ...fileTarget, kind: 'rename', stem: base })
                                    }}
                                  />
                                )}
                                <IconButton
                                  icon="file-export"
                                  label={t('saves.export')}
                                  tooltipSide="top"
                                  disabled={busy}
                                  onClick={() =>
                                    void perform({
                                      ...fileTarget,
                                      kind: 'export',
                                      backup: showBackups,
                                      cloud,
                                    })
                                  }
                                />
                                {cloud ? (
                                  <IconButton
                                    icon="copy"
                                    label={t('saves.copyCloud')}
                                    tooltipSide="top"
                                    disabled={busy || running}
                                    onClick={() =>
                                      void perform(
                                        { ...fileTarget, kind: 'copyCloud' },
                                        'saves.copied',
                                      )
                                    }
                                  />
                                ) : showBackups ? (
                                  <IconButton
                                    icon="history"
                                    label={t('saves.restore')}
                                    tooltipSide="top"
                                    disabled={busy || running}
                                    onClick={() =>
                                      void perform(
                                        { ...fileTarget, kind: 'restore' },
                                        'saves.restored',
                                      )
                                    }
                                  />
                                ) : (
                                  <IconButton
                                    icon="copy"
                                    label={t('saves.backup')}
                                    tooltipSide="top"
                                    disabled={busy}
                                    onClick={() =>
                                      void perform(
                                        { ...fileTarget, kind: 'backup' },
                                        'saves.backedUp',
                                      )
                                    }
                                  />
                                )}
                                {!cloud && (
                                  <IconButton
                                    icon="trash"
                                    label={t(showBackups ? 'saves.recycle' : 'saves.delete')}
                                    tooltipSide="top"
                                    danger
                                    disabled={busy || (running && !showBackups)}
                                    onClick={(event) => {
                                      deleteOrigin.current = event.currentTarget
                                      setPending([file])
                                    }}
                                  />
                                )}
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                </div>
              ) : (
                <div ref={revealEmpty} className="saves-empty" role="status">
                  <Icon
                    className="saves-empty-icon"
                    name={
                      term || filter !== 'all'
                        ? 'search'
                        : cloud
                          ? 'cloud'
                          : showBackups
                            ? 'history'
                            : 'device-floppy'
                    }
                    size={52}
                  />
                  <p>{t(emptyMessage())}</p>
                  {source === 'local' && !data.files.length && resetDirectoryButton}
                </div>
              )}
            </div>
          </>
        )}
        {!loaded && <SkeletonGroup handoff shapes={['line', 'line', 'line']} aria-busy="true" />}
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
      {batch && selected && (
        <FloatingActionBar
          summary={
            <>
              <strong aria-live="polite">{t('saves.selected', { count: checked.length })}</strong>
              <Btn
                size="sm"
                variant="ghost"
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
            </>
          }
        >
          <Btn
            variant="primary"
            disabled={busy || !checked.length || (running && source !== 'local')}
            onClick={() => void runBatch(primary, checked)}
          >
            <Icon name={cloud ? 'download' : showBackups ? 'history' : 'copy'} />
            {t('saves.' + primary)}
          </Btn>
          <Btn
            disabled={busy || !checked.length}
            onClick={() => void runBatch(exportOperation, checked)}
          >
            <Icon name="file-export" />
            {t('saves.export')}
          </Btn>
          {!cloud && (
            <Btn
              variant="danger-outline"
              disabled={busy || !checked.length || (running && !showBackups)}
              onClick={(event) => {
                deleteOrigin.current = event.currentTarget
                setPending(checked)
              }}
            >
              <Icon name="trash" />
              {t(showBackups ? 'saves.recycle' : 'saves.delete')}
            </Btn>
          )}
        </FloatingActionBar>
      )}
      {/* 行点击展开的存档详情：右侧滑出面板，含完整路径与目录切换 */}
      <div
        className={`drawer-root saves-drawer${detailOpen && selected && target ? ' open' : ''}`}
        inert={!detailOpen || !selected || !target}
      >
        <div className="drawer-scrim" onClick={() => setDetailOpen(false)} />
        <aside ref={drawer} className="drawer saves-drawer-panel">
          {selected && target && (
            <article className="saves-detail" aria-live="polite">
              <header className="save-heading">
                <span className="save-symbol">
                  <Icon name={saveIcon(selected)} size={25} />
                </span>
                <strong className="selectable">
                  {title(selected) === selected.name ? saveStem(selected.name) : title(selected)}
                </strong>
                <IconButton
                  icon="x"
                  label={t('common.close')}
                  onClick={() => setDetailOpen(false)}
                />
              </header>
              <dl className="save-stats">
                <div>
                  <dt>{t('saves.type')}</dt>
                  <dd>{t('saves.' + (selected.saveType ?? 'unknown'))}</dd>
                </div>
                <div>
                  <dt>{t('saves.bySize')}</dt>
                  <dd>{size(selected.bytes)}</dd>
                </div>
              </dl>
              <dl className="save-facts">
                {[
                  [t('saves.country'), selected.country],
                  [t('saves.gameDate'), selected.date],
                  [t('saves.version'), selected.version],
                  [t('saves.byName'), selected.name],
                  [
                    t(showBackups ? 'saves.backupTime' : 'saves.modified'),
                    selected.modifiedAt ? date.format(selected.modifiedAt) : null,
                  ],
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
              <div className="saves-directory saves-directory-detail">
                <div className="saves-path">
                  <span>{t('saves.directory')}</span>
                  <p className="selectable">{data?.directory}</p>
                </div>
                <Btn
                  size="sm"
                  variant="ghost"
                  disabled={busy || batch}
                  onClick={() => void perform({ kind: 'chooseDirectory' })}
                >
                  {t('saves.choose')}
                </Btn>
                {resetDirectoryButton}
              </div>
              {isResume(selected) && resume && (
                <Btn
                  variant="primary"
                  disabled={running || busy || !onResume}
                  onClick={() => onResume?.(resume)}
                >
                  <Icon name="player-play-filled" />
                  {t('saves.resume')}
                </Btn>
              )}
              <div className="saves-filter">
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
                    onClick={() => void perform({ ...target, kind: 'copyCloud' }, 'saves.copied')}
                  >
                    {t('saves.copyCloud')}
                  </Btn>
                ) : showBackups ? (
                  <>
                    <Btn
                      disabled={busy}
                      onClick={(event) => {
                        deleteOrigin.current = event.currentTarget
                        setPending([selected])
                      }}
                    >
                      {t('saves.recycle')}
                    </Btn>
                    <Btn
                      variant="primary"
                      disabled={busy || running}
                      onClick={() => void perform({ ...target, kind: 'restore' }, 'saves.restored')}
                    >
                      {t('saves.restore')}
                    </Btn>
                  </>
                ) : (
                  <Btn
                    variant={isResume(selected) ? 'default' : 'primary'}
                    disabled={busy}
                    onClick={() => void perform({ ...target, kind: 'backup' }, 'saves.backedUp')}
                  >
                    <Icon name="copy" />
                    {t('saves.backup')}
                  </Btn>
                )}
                {source === 'local' && (
                  <div className="save-file-actions">
                    {(['rename', 'duplicate', 'delete'] as const).map((kind) => (
                      <IconButton
                        key={kind}
                        icon={{ rename: 'pencil', duplicate: 'copy', delete: 'trash' }[kind]}
                        label={t('saves.' + kind)}
                        tooltipSide="top"
                        danger={kind === 'delete'}
                        disabled={busy || running}
                        onClick={(event) => {
                          editOrigin.current = event.currentTarget
                          const base = saveStem(selected.name)
                          setStem(kind === 'duplicate' ? base + ' (1)' : base)
                          setError('')
                          setEdit({ ...target, kind, stem: base })
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            </article>
          )}
        </aside>
      </div>
      <ModalDialog
        compact
        open={pending.length > 0}
        tone="danger"
        originRef={deleteOrigin}
        deleteMarkRef={batchDeleteMark}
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
        icon="pencil"
        originRef={editOrigin}
        deleteMarkRef={edit?.kind === 'delete' ? deleteMark : undefined}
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
              data-dialog-cancel={edit?.kind === 'delete' || undefined}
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
        {edit?.kind === 'delete' ? (
          <>
            <p>{edit.file}</p>
            <p>{t('saves.deleteHint')}</p>
          </>
        ) : (
          <div className="save-name-editor">
            <div className="save-original">
              <span>{t('saves.originalName')}</span>
              <strong className="selectable">{edit?.file}</strong>
            </div>
            <label>
              {t('saves.stem')}
              <span className="save-name-field">
                <Input
                  value={stem}
                  disabled={busy}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setStem(event.currentTarget.value)}
                />
                <span>{edit?.file.match(/\.[^./]+$/)?.[0]}</span>
              </span>
            </label>
          </div>
        )}
        {error && <p role="alert">{t(error)}</p>}
      </ModalDialog>
    </section>
  )
}
