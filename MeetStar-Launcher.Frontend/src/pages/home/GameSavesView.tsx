import { useEffect, useImperativeHandle, useState } from 'react'
import Icon from '../../components/ui/Icon'
import { gameSaves, type ResumeSave, type SaveFile, type SaveLibrary } from '../../api/gameSaves'
import { IpcError } from '../../api/ipc'
import IconButton from '../../components/ui/IconButton'
import Btn from '../../components/ui/Btn'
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
  const [showBackups, setShowBackups] = useState(false)
  const [selectedName, setSelectedName] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let current = true
    void gameSaves(name, { kind: 'list' }).then(
      (files) => {
        if (!current) return
        setData(files)
        setLoaded(true)
        setError('')
        if (files?.files.length) {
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
        if (success) notify(t(success))
      }
      setError('')
      setRefresh((value) => value + 1)
    } catch (reason) {
      const key = errorKey(reason)
      setError(key)
      notify(t(key), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  function isResume(file: SaveFile): boolean {
    return (
      !showBackups &&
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
  const files = (showBackups ? data?.backups : data?.files) ?? []
  const term = query.trim().toLocaleLowerCase()
  const visible = files.filter((file) =>
    [title(file), file.name, file.country, file.date, file.version].some((value) =>
      value?.toLocaleLowerCase().includes(term),
    ),
  )
  if (sort === 'name') visible.sort((a, b) => a.name.localeCompare(b.name, locale))
  if (sort === 'size') visible.sort((a, b) => b.bytes - a.bytes)
  const selected = visible.find((file) => file.name === selectedName) ?? visible[0]
  const panel = useEnter<HTMLElement>('page')
  const content = useChangeTween<HTMLDivElement>(showBackups ? 'backups' : 'local', (el) =>
    playEnter(el, 'page'),
  )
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
        <span className="preferences-game">{name}</span>
      </div>
      <div className="saves-workspace">
        {data && (
          <>
            <div className="saves-toolbar">
              <Segmented
                label={t('saves.title')}
                value={showBackups ? 'backups' : 'local'}
                options={[
                  { value: 'local', label: t('saves.local') + ' (' + data.files.length + ')' },
                  {
                    value: 'backups',
                    label: t('saves.backups') + ' (' + data.backups.length + ')',
                  },
                ]}
                onChange={(value) => {
                  if (showBackups === (value === 'backups')) return
                  setShowBackups(value === 'backups')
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
                  onChange={(event) => setQuery(event.currentTarget.value)}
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
              <div className="saves-filter">
                <IconButton
                  icon="refresh"
                  label={t('saves.refresh')}
                  disabled={busy}
                  onClick={() => setRefresh((value) => value + 1)}
                />
                <Btn
                  disabled={busy || running}
                  onClick={() => void perform({ kind: 'import' }, 'saves.imported')}
                >
                  <Icon name="download" size={17} />
                  {t('saves.import')}
                </Btn>
              </div>
            </div>
            <div ref={content} className="saves-content">
              {showBackups && <p>{t('saves.restoreHint')}</p>}
              {running && <p>{t('saves.running')}</p>}
              {selected && target ? (
                <div className="saves-browser">
                  <div className="saves-list" ref={list}>
                    <ul key={String(showBackups)}>
                      {visible.map((file) => (
                        <li key={file.name}>
                          <Btn
                            className="saves-entry"
                            variant="ghost"
                            aria-pressed={file === selected}
                            onClick={() => setSelectedName(file.name)}
                          >
                            {file === selected && (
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
                                  file.modifiedAt ? date.format(file.modifiedAt) : null,
                                  size(file.bytes),
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            </span>
                            <Icon name="chevron-right" size={16} />
                          </Btn>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <article
                    key={String(showBackups)}
                    ref={detail}
                    className="saves-detail"
                    aria-live="polite"
                  >
                    <header className="save-heading">
                      <span className="save-symbol">
                        <Icon name={saveIcon(selected)} size={25} />
                      </span>
                      <strong>{title(selected)}</strong>
                    </header>
                    <dl>
                      {[
                        [
                          t('saves.byName'),
                          title(selected) !== selected.name ? selected.name : null,
                        ],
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
                      <Btn
                        variant="default"
                        disabled={busy}
                        onClick={() =>
                          void perform({ ...target, kind: 'export', backup: showBackups })
                        }
                      >
                        {t('saves.export')}
                      </Btn>
                      {showBackups ? (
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
                          {t('saves.backup')}
                        </Btn>
                      )}
                    </div>
                  </article>
                </div>
              ) : (
                <div className="saves-empty" role="status">
                  <Icon name={term ? 'search' : showBackups ? 'copy' : 'device-floppy'} size={32} />
                  <p>
                    {t(term ? 'saves.noResults' : showBackups ? 'saves.noBackups' : 'saves.empty')}
                  </p>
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
                  disabled={busy}
                  onClick={() => void perform({ kind: 'chooseDirectory' })}
                >
                  {t('saves.choose')}
                </Btn>
                {data.isCustom && (
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={busy}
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
        {error && (
          <div className="saves-toolbar">
            <p role="alert">{t(error)}</p>
            {!data && (
              <Btn size="sm" onClick={() => setRefresh((value) => value + 1)}>
                {t('saves.refresh')}
              </Btn>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
