import { watchModFiles } from '../../api/modFiles'
import Input from '../../components/ui/Input'
import IconButton from '../../components/ui/IconButton'
import { notify } from '../../components/ui/toast'
import RefreshIcon from '../../components/ui/RefreshIcon'
import Select from '../../components/ui/Select'
import InstallList from './InstallList'
import { useModFilter } from './modFilters'
import { useInstallQueue, missingChoices } from './installQueue'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Tooltip } from '../../components/ui/Tooltip'
import DropdownContent from '../../components/ui/DropdownContent'
import ModalDialog from '../../components/ui/ModalDialog'
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react'
import { onBusEvent, BUS_TOPICS } from '../../api/bus'
import {
  deleteModpack,
  exportModpack,
  importMod,
  importModpack,
  loadMods,
  lookupWorkshop,
  openModPage,
  subscribeMod,
  saveModpack,
  analyzeMods,
  cancelEventAnalysis,
  checkModpack,
  trackMissing,
  previewModpack,
  updateModpack,
  type PackPreview,
  type ModCheck,
  modpackHistory,
  lockModpack,
  rollbackModpack,
  previewRollback,
  addModTask,
} from '../../api/mods'
import { modDisplayName, modSearchText } from '../../i18n/modNames'
import { useLocale } from '../../i18n/react'
import DeleteMark from '../../components/ui/DeleteMark'
import {
  playDeleteMark,
  revealEmpty,
  useEnter,
  useForceMountPresence,
  useLayoutMotion,
} from '../../motion'
import type {
  InstalledMod,
  ModAnalysis,
  ScanProgress,
  Modpack,
  ModpackRevision,
  ModState,
} from '../../types'
import Count from '../../components/ui/Count'
import Btn from '../../components/ui/Btn'
import ModIcon from '../../components/ModIcon'
import { workshopItemId } from './workshopItemId'
import Icon from '../../components/ui/Icon'
import LoadingBar from '../../components/ui/LoadingBar'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { packDiff } from './packDiff'
import EventReport from './EventReport'
import './ModsView.css'

/** 页面导航在卸载编辑器前询问是否丢弃未保存的整合包。 */
export interface ModsViewHandle {
  confirmLeave: () => boolean
}

/** 整合包编辑器与当前配置页共用的导航和启动入口。 */
export interface ModsViewProps {
  deepAnalysis?: boolean
  missions?: boolean
  stellaris?: boolean
  cities?: boolean
  ref?: Ref<ModsViewHandle>
  game: string
  launching: boolean
  running?: boolean
  onTasks?: () => void
  onBack: () => void
  onLaunch: (pack: string) => void
  errorMessage: (error: unknown) => string
}

const newDraft = (): Modpack => ({ name: '', modIds: [] })

/** 卡片、导入预览和当前组合进入编辑器时提供的初始选择。 */
export interface EditorTarget {
  name?: string
  ids?: string[]
  preview?: PackPreview
  sources?: boolean
  appendIds?: string[]
  appendId?: string
}

function SourceAction({
  menu,
  children,
  onClick,
  disabled,
  ...props
}: ComponentProps<typeof Btn> & { menu: boolean }) {
  if (menu)
    return (
      <Menu.Item className="menu-item" disabled={disabled} asChild>
        <button type="button" disabled={disabled} onClick={onClick}>
          {children}
        </button>
      </Menu.Item>
    )
  return (
    <Btn {...props} disabled={disabled} onClick={onClick}>
      {children}
    </Btn>
  )
}

export default function ModsView({
  target,
  deepAnalysis = false,
  missions = false,
  stellaris = false,
  cities = false,
  ref,
  game,
  launching,
  running,
  onBack,
  onTasks,
  onLaunch,
  errorMessage,
}: ModsViewProps & { target?: EditorTarget }) {
  const { t, locale } = useLocale()
  const [subscribedIds, setSubscribedIds] = useState(new Set<string>())
  const [data, setData] = useState<ModState | null>(null)
  const [catalogError, setCatalogError] = useState<unknown>(null)
  const [draft, setDraft] = useState<Modpack>(newDraft)
  const [originalName, setOriginalName] = useState<string | undefined>()
  const sourcesOnly = !!target?.sources
  const [showSources, setShowSources] = useState(!!target?.sources)
  const [naming, setNaming] = useState<'new' | 'rename' | 'copy' | 'save' | null>(null)
  const [sourcesHidden, sourcesRef] = useForceMountPresence(showSources, 'disclosure')
  const [nameInput, setNameInput] = useState('')
  const panel = useEnter<HTMLElement>('page')
  const listRef = useLayoutMotion(
    !!data && !sourcesOnly,
    '.mods-item[data-layout-key]',
    Infinity,
    true,
  )
  const queue = useInstallQueue(game)
  const [query, setQuery] = useModFilter(game, 'editor')
  const searchRef = useRef<HTMLInputElement>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const deleteMark = useRef<SVGSVGElement>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [source, setSource] = useState<'local' | 'steam' | 'paradox'>('local')
  const [sourceInput, setSourceInput] = useState('')
  const [workshop, setWorkshop] = useState<{ id: string; title: string } | null>(null)
  const [status, setStatus] = useState('')
  const [report, setReport] = useState<{
    key: string
    scan: ModState | null
    value: ModAnalysis
  } | null>(null)
  const [sharing, setSharing] = useState<{
    revision: ModpackRevision
    referencesOnly: boolean
  } | null>(null)
  const [copyName, setCopyName] = useState<string | null>(null)
  const [preview, setPreview] = useState<(PackPreview & { rollbackNumber?: number }) | null>(null)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState<{ scan: ModState; items: ModCheck[] } | null>(null)
  const checks = checked?.scan === data ? checked.items : null
  const checkBusy = checking && !checks
  const request = useRef(0)
  const draftKey = JSON.stringify([game, draft])
  const eventRequest = useRef<number | null>(null)
  const [progress, setProgress] = useState<ScanProgress | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  useEffect(
    () => () => {
      const id = eventRequest.current
      if (id !== null) {
        eventRequest.current = null
        request.current++
        setAnalyzing(false)
        void cancelEventAnalysis(id).catch(console.error)
      }
    },
    [draftKey],
  )
  const [history, setHistory] = useState<ModpackRevision[] | null>(null)

  const initialize = useEffectEvent((result: ModState) => {
    const selected = target
      ? result.packs.find((pack) => pack.name === target.name)
      : result.packs[0]
    edit(selected)
    if (target?.name && !selected) setStatus(t('mods.packGone'))
    if (selected && target?.appendIds) for (const id of target.appendIds) addReference(id)
    if (selected && target?.appendId) addReference(target.appendId)
    if (target?.ids) {
      setDraft({ name: '', modIds: target.ids })
      openNaming('save')
    }
    if (target?.preview) {
      setCopyName(t('mods.copyName', { name: target.preview.candidate.name }))
      setPreview(target.preview)
    }
  })
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | undefined
    setBusy(true)
    void loadMods(game)
      .then((result) => {
        if (!disposed) {
          setData(result)
          initialize(result)
        }
      })
      .catch((failure) => {
        if (!disposed) setError(failure)
      })
      .finally(() => {
        if (!disposed) setBusy(false)
      })
    void onBusEvent<Modpack[]>(BUS_TOPICS.MODPACKS_CHANGED, () => {
      // 事件可能由插件发布，重新读取宿主权威状态。
      void loadMods(game)
        .then((result) => {
          if (!disposed) setData(result)
        })
        .catch((failure) => {
          if (!disposed) setError(failure)
        })
    })
      .then((cleanup) => {
        if (disposed) cleanup()
        else unlisten = cleanup
      })
      .catch((failure) => {
        if (!disposed) setError(failure)
      })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [game, target])

  const savedPack = data?.packs.find((pack) => pack.name === originalName)
  const isDirty =
    !savedPack ||
    savedPack.name !== draft.name ||
    savedPack.modIds.length !== draft.modIds.length ||
    savedPack.modIds.some((id, index) => id !== draft.modIds[index])
  const confirmLeave = useCallback((): boolean => {
    return (
      !isDirty || (!draft.name && !draft.modIds.length) || window.confirm(t('mods.discardChanges'))
    )
  }, [isDirty, draft, t])
  useImperativeHandle(ref, () => ({ confirmLeave }))

  // 全屏弹窗：Esc 请求关闭，走 confirmLeave 守卫（未保存草稿先询问）。
  const closeRef = useRef(onBack)
  useEffect(() => {
    closeRef.current = onBack
  }, [onBack])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('.mods-menu[data-state="open"], .dialog:not([hidden])')
      )
        return
      // 吃掉本次按键：弹窗开着时 App 全局 Esc 不再处理视图返回
      event.preventDefault()
      if (confirmLeave()) closeRef.current()
    }
    document.body.addEventListener('keydown', onKey)
    return () => document.body.removeEventListener('keydown', onKey)
  }, [confirmLeave])

  const modById = useMemo(
    () =>
      new Map(
        data?.mods.map((mod) => [
          mod.id,
          { ...mod, originalName: mod.name, name: modDisplayName(mod.id, mod.name, locale) },
        ]),
      ),
    [data?.mods, locale],
  )
  const enabled = new Set(draft.modIds)
  const missing = draft.modIds.filter((id) => !modById.get(id)?.isAvailable).length
  const isSnapshot = !isDirty && !!originalName && !!data?.lockedPacks?.includes(originalName)
  const currentReport = report?.key === draftKey && report.scan === data ? report.value : null
  useEffect(() => {
    let disposed = false
    if (!checking || !data || !savedPack || isDirty) return
    void checkModpack(game, savedPack)
      .then((items) => {
        if (!disposed) setChecked({ scan: data, items })
      })
      .catch((failure) => {
        if (!disposed) {
          setError(failure)
          setChecking(false)
        }
      })
    return () => {
      disposed = true
    }
  }, [checking, game, savedPack, isDirty, data])
  const issues =
    checks?.filter((item) => item.status !== 'installed' && item.status !== 'verified') ?? []
  const trackable = issues.filter(
    (item) =>
      item.status === 'missing' && !item.taskId && /^(steam|paradox):[1-9]\d{0,19}$/.test(item.id),
  )
  const missingSteam = missingChoices(draft.modIds, modById)
  const choices = missingSteam.filter(
    (item) =>
      !subscribedIds.has(item.id) &&
      !checks?.some(
        (check) => check.id === 'steam:' + item.id && (check.subscribed || check.taskId),
      ),
  )
  const revision = checks?.[0]?.revision
  const unknown = issues.filter((item) => item.status === 'unknown').length
  const searchQuery = query.trim().toLowerCase()
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [listRef, searchQuery])

  const catalog = data?.mods.filter((mod) => !enabled.has(mod.id)) ?? []
  const visibleIds = catalog
    .filter((mod) => !searchQuery || modSearchText(mod.id, mod.name).includes(searchQuery))
    .map((mod) => mod.id)
  const locked = busy || launching || analyzing
  useEffect(() => {
    if (!data || locked) return
    let disposed = false
    let pending = false
    let queued = false
    async function refreshCatalog() {
      if (disposed || document.hidden) return
      if (pending) {
        queued = true
        return
      }
      pending = true
      try {
        const next = await loadMods(game)
        if (disposed) return
        setCatalogError(null)
        // 仅目录变化时替换扫描结果，保留草稿和未过期的分析、预检报告。
        setData((current) => {
          if (!current || current !== data) return current
          if (
            JSON.stringify(current.mods) === JSON.stringify(next.mods) &&
            JSON.stringify(current.warnings) === JSON.stringify(next.warnings)
          )
            return current
          return { ...current, mods: next.mods, warnings: next.warnings }
        })
      } catch (reason) {
        if (!disposed) setCatalogError(reason)
      } finally {
        pending = false
        if (queued && !disposed) {
          queued = false
          void refreshCatalog()
        }
      }
    }
    const reload = () => {
      if (!document.hidden) void refreshCatalog()
    }
    const unwatch = watchModFiles([game], (change) => {
      if (change.catalog) reload()
    })
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    return () => {
      disposed = true
      unwatch()
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [game, data, locked])
  const onlineId = source === 'steam' ? workshopItemId(sourceInput) : sourceInput.trim()
  const sourceLabel = t(
    source === 'local'
      ? 'mods.localName'
      : source === 'steam'
        ? 'mods.workshopInput'
        : 'mods.onlineId',
  )
  const validOnlineId = /^[1-9][0-9]{0,19}$/.test(onlineId)

  async function runAnalysis(deep: boolean, force = false) {
    const seq = ++request.current
    const id = Date.now()
    eventRequest.current = id
    setProgress(null)
    setAnalyzing(true)
    setStatus('')
    setReport(null)
    setError(null)
    try {
      const value = await analyzeMods(
        game,
        { ...draft, name: draft.name.trim() },
        id,
        deep,
        force,
        (update) => {
          if (seq === request.current && eventRequest.current === id) setProgress(update)
        },
      )
      if (seq === request.current) setReport({ key: draftKey, scan: data, value })
    } catch (reason) {
      if (seq === request.current) setError(reason)
    } finally {
      if (seq === request.current) {
        eventRequest.current = null
        setAnalyzing(false)
      }
    }
  }

  function cancelScan() {
    const id = eventRequest.current
    if (id === null) return
    request.current++
    eventRequest.current = null
    setAnalyzing(false)
    void cancelEventAnalysis(id).catch(setError)
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    setStatus('')
    try {
      await action()
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  function addReference(id: string) {
    setDraft((current) =>
      current.modIds.includes(id) ? current : { ...current, modIds: [...current.modIds, id] },
    )
  }

  function install(sourceType: 'folder' | 'zip') {
    void perform(async () => {
      const id = await importMod(
        game,
        sourceType,
        source === 'local' ? sourceInput.trim() || undefined : undefined,
        source === 'paradox' ? onlineId : undefined,
      )
      if (id) {
        setData(await loadMods(game))
        setStatus(t('mods.imported'))
      }
    })
  }

  function reviewExport(referencesOnly: boolean) {
    if (!originalName || isDirty) return
    void perform(async () => {
      const revision = (await modpackHistory(game, originalName)).at(-1)
      if (revision) setSharing({ revision, referencesOnly })
    })
  }
  const sharedIds = sharing?.revision.pack.modIds ?? []
  const localIds = sharedIds.filter((id) => id.startsWith('local:'))
  const diff = preview && packDiff(preview)
  const pendingItems =
    preview?.items.filter((item) => item.status !== 'installed' && item.status !== 'verified') ?? []
  const changed =
    diff &&
    (preview?.rollbackNumber !== undefined ||
      diff.lockChanged ||
      diff.added.length + diff.removed.length + diff.moved.length + diff.changed.length > 0)
  function applyUpdate(asCopy = false) {
    if (!preview || (!changed && !asCopy) || busy) return
    const unlock = !asCopy && !!preview.current.locks && !preview.locks
    if (unlock && !window.confirm(t('mods.confirmUnlock'))) return
    setPreview(null)
    void perform(async () => {
      if (preview.rollbackNumber !== undefined) {
        await rollbackModpack(
          game,
          preview.current.pack.name,
          preview.rollbackNumber,
          preview.token,
        )
        edit(preview.candidate)
        setData(await loadMods(game))
        setChecking(true)
        setStatus(t('mods.restored', { number: preview.rollbackNumber }))
        setHistory(await modpackHistory(game, preview.candidate.name))
        return
      }
      const pack = await updateModpack(
        game,
        preview.token,
        unlock,
        asCopy ? copyName?.trim() : undefined,
      )
      edit(pack)
      setData(await loadMods(game))
      setChecking(true)
      setStatus(t(asCopy ? 'mods.packImported' : 'mods.updated'))
    })
  }

  function importPack() {
    if (isDirty && (draft.name || draft.modIds.length) && !window.confirm(t('mods.discardChanges')))
      return
    void perform(async () => {
      const pack = await importModpack(game)
      if (pack && 'token' in pack) {
        setCopyName(t('mods.copyName', { name: pack.candidate.name }))
        setPreview(pack)
        return
      }
      if (pack) {
        setData(await loadMods(game))
        edit(pack)
        setChecking(true)
        setStatus(t('mods.packImported'))
      }
    })
  }

  function sourceButton(
    id: string,
    tracked = false,
    mode: 'inline' | 'menu' | 'lookup' = 'inline',
  ) {
    const [provider, itemId] = id.split(':')
    if (
      (provider !== 'steam' && provider !== 'paradox') ||
      !/^[1-9][0-9]{0,19}$/.test(itemId ?? '')
    )
      return null
    const menu = mode === 'menu'
    const actions = (
      <>
        <SourceAction
          menu={menu}
          size="sm"
          variant="ghost"
          disabled={locked}
          onClick={() => void perform(() => openModPage(game, provider, itemId))}
        >
          {t('mods.openPage')}
        </SourceAction>
        {provider === 'steam' &&
          data?.canSubscribe &&
          (mode === 'lookup' || !modById.get(id)?.isAvailable) && (
            <SourceAction
              menu={menu}
              disabled={
                locked ||
                subscribedIds.has(itemId) ||
                checks?.some((item) => item.id === id && item.subscribed)
              }
              onClick={() =>
                void perform(async () => {
                  const ids = await subscribeMod(game, itemId)
                  queue.remove(itemId)
                  setSubscribedIds(new Set(ids))
                  setChecked(
                    (prev) =>
                      prev && {
                        ...prev,
                        items: prev.items.map((item) =>
                          item.id === id
                            ? { ...item, subscribed: true, subscriptionError: undefined }
                            : item,
                        ),
                      },
                  )
                  setStatus(t('mods.subscribedNotice'))
                })
              }
            >
              {t(
                subscribedIds.has(itemId) ||
                  checks?.some((item) => item.id === id && item.subscribed)
                  ? 'mods.subscribed'
                  : 'mods.subscribe',
              )}
            </SourceAction>
          )}
        {tracked ? (
          <SourceAction menu={menu} size="sm" variant="ghost" onClick={onTasks}>
            {t('mods.tracking')}
          </SourceAction>
        ) : (
          <SourceAction
            menu={menu}
            size="sm"
            variant="ghost"
            disabled={locked}
            onClick={() =>
              void perform(async () => {
                const task = await addModTask(game, provider, itemId)
                setChecked(
                  (current) =>
                    current && {
                      ...current,
                      items: current.items.map((item) =>
                        item.id === id ? { ...item, taskId: task.id } : item,
                      ),
                    },
                )
                setStatus(t('downloads.tracked'))
              })
            }
          >
            {t('downloads.track')}
          </SourceAction>
        )}
      </>
    )

    if (!menu) return actions
    return (
      <Menu.Root>
        <Tooltip content={t('mods.moreActions')} side="top">
          <Menu.Trigger className="icon-btn icon-action" aria-label={t('mods.moreActions')}>
            <Icon name="dots" size={18} />
          </Menu.Trigger>
        </Tooltip>
        <Menu.Portal>
          <DropdownContent className="menu mods-menu" sideOffset={5}>
            {actions}
          </DropdownContent>
        </Menu.Portal>
      </Menu.Root>
    )
  }

  function edit(pack?: Modpack) {
    request.current++
    setChecked(null)
    setChecking(false)
    setHistory(null)
    setReport(null)
    setOriginalName(pack?.name)
    setDraft(pack ? { ...pack, modIds: [...pack.modIds] } : newDraft())
    setConfirmDelete(false)
    setError(null)
  }

  function openNaming(mode: NonNullable<typeof naming>) {
    setError(null)
    setNameInput(
      mode === 'copy'
        ? t('mods.copyName', { name: draft.name })
        : mode === 'rename'
          ? draft.name
          : '',
    )
    setNaming(mode)
  }

  async function refresh(check = false) {
    setRefreshing(!check)
    request.current++
    setChecked(null)
    setChecking(false)
    setReport(null)
    setBusy(true)
    setError(null)
    try {
      setData(await loadMods(game))
      setChecking(check)
      if (!check) notify(t('toast.modsRefreshed'))
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
      setRefreshing(false)
    }
  }

  async function save() {
    if (naming === 'new' && !confirmLeave()) return
    setBusy(true)
    setError(null)
    try {
      const pack = {
        modIds: naming === 'new' ? [] : draft.modIds,
        name: naming ? nameInput.trim() : draft.name,
      }
      const packs = await saveModpack(
        game,
        pack,
        naming === 'new' || naming === 'copy' ? undefined : originalName,
      )
      setNaming(null)
      setData(await loadMods(game))
      edit(packs.find((item) => item.name === pack.name))
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!originalName) return
    setBusy(true)
    try {
      const packs = await deleteModpack(game, originalName)
      await playDeleteMark(deleteMark.current)
      setData((current) => current && { ...current, packs })
      edit(packs[0])
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
      setConfirmDelete(false)
    }
  }

  function toggle(id: string) {
    setDraft((current) => ({
      ...current,
      modIds: current.modIds.includes(id)
        ? current.modIds.filter((item) => item !== id)
        : [...current.modIds, id],
    }))
  }

  function move(id: string, target: number) {
    setDraft((current) => {
      const ids = [...current.modIds]
      const index = ids.indexOf(id)
      if (index < 0 || target < 0 || target >= ids.length || index === target) return current
      ids.splice(index, 1)
      ids.splice(target, 0, id)
      return { ...current, modIds: ids }
    })
  }

  function modLabel(mod: InstalledMod | undefined, id: string) {
    const name = mod?.name ?? modDisplayName(id, id, locale)
    return (
      <>
        <ModIcon mod={mod} name={name} />
        <span className="mods-row-label">
          <strong title={modById.get(id)?.originalName ?? name}>{name}</strong>
          <span className="mods-row-meta">
            {mod?.version && <span>{mod.version}</span>}
            {mod && <span className="mods-inline-provider">{t(`mods.source.${mod.source}`)}</span>}
            {mod?.supportedVersion && (
              <span>{t('mods.supportedVersion', { version: mod.supportedVersion })}</span>
            )}
            {!mod?.isAvailable && (
              <span className="mods-missing">
                <Icon name="info-circle" size={14} />
                {t('mods.missing')}
              </span>
            )}
          </span>
        </span>
      </>
    )
  }

  const nameRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!naming) return
    // 等菜单归还焦点后再选中名称，便于直接输入。
    const frame = requestAnimationFrame(() => {
      nameRef.current?.focus()
      nameRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [naming])

  const closeNaming = () => {
    if (!busy) {
      setNaming(null)
      setError(null)
    }
  }

  return (
    <section ref={panel} className="mods-view mods-manager">
      <header className="mods-heading">
        <IconButton
          icon="chevron-left"
          tooltipSide="top"
          label={t('mods.close')}
          onClick={() => {
            if (confirmLeave()) onBack()
          }}
        />
        <div className="mods-heading-copy">
          <h1 className="page-title">
            {t(originalName ? 'mods.editPacks' : sourcesOnly ? 'mods.addMods' : 'mods.newPack')}
          </h1>
        </div>
        {data && !sourcesOnly && (
          <div className="mods-pack-actions">
            <Menu.Root>
              <Menu.Trigger
                className="btn mods-pack"
                disabled={locked}
                aria-label={t('mods.packs') + ' ' + (originalName ?? '')}
              >
                <span>{originalName ?? t('mods.packs')}</span>
                <Icon name="chevron-right" size={14} />
              </Menu.Trigger>
              <Menu.Portal>
                <DropdownContent
                  className="menu mods-menu"
                  sideOffset={5}
                  align="start"
                  collisionPadding={12}
                >
                  <Menu.RadioGroup
                    value={originalName ?? ''}
                    onValueChange={(name) => {
                      if (name !== originalName && confirmLeave()) {
                        edit(data.packs.find((pack) => pack.name === name))
                      }
                    }}
                  >
                    {data.packs.map((pack) => (
                      <Menu.RadioItem className="menu-item" key={pack.name} value={pack.name}>
                        <span title={pack.name}>{pack.name}</span>
                        <Menu.ItemIndicator>
                          <Icon name="check" size={15} />
                        </Menu.ItemIndicator>
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                  {data.packs.length > 0 && <Menu.Separator />}
                  <Menu.Item className="menu-item" onSelect={() => openNaming('new')}>
                    <Icon name="plus" />
                    {t('mods.newPack')}
                  </Menu.Item>
                  <Menu.Item className="menu-item" onSelect={() => void importPack()}>
                    <Icon name="file-import" />
                    {t('mods.importPack')}
                  </Menu.Item>
                </DropdownContent>
              </Menu.Portal>
            </Menu.Root>
            {isDirty && (draft.name || draft.modIds.length > 0) && (
              <span className="mods-pack-state">{t('mods.unsaved')}</span>
            )}
            {isSnapshot && <span className="mods-pack-state">{t('mods.locked')}</span>}
            <Menu.Root>
              <Tooltip content={t('mods.moreActions')} side="top">
                <Menu.Trigger
                  className="icon-btn icon-action"
                  aria-label={t('mods.moreActions')}
                  disabled={locked || (!originalName && !draft.modIds.length)}
                >
                  <Icon name="dots" size={18} />
                </Menu.Trigger>
              </Tooltip>
              <Menu.Portal>
                <DropdownContent
                  className="menu mods-menu"
                  sideOffset={5}
                  align="end"
                  collisionPadding={12}
                >
                  {originalName && (
                    <>
                      {' '}
                      <Menu.Item className="menu-item" onSelect={() => openNaming('rename')}>
                        <Icon name="pencil" />
                        {t('mods.edit')}
                      </Menu.Item>
                      <Menu.Item className="menu-item" onSelect={() => openNaming('copy')}>
                        <Icon name="copy" />
                        {t('mods.copy')}
                      </Menu.Item>
                      <Menu.Item
                        className="menu-item"
                        disabled={locked || !originalName}
                        onSelect={() => {
                          if (isDirty) {
                            setStatus(t('mods.saveFirst'))
                            return
                          }
                          void perform(async () => {
                            setCopyName(null)
                            setPreview(await previewModpack(game, draft))
                          })
                        }}
                      >
                        <Icon name="git-compare" />
                        {t('mods.compare')}
                      </Menu.Item>
                      <Menu.Item
                        className="menu-item"
                        disabled={locked || isDirty || !originalName}
                        onSelect={() => reviewExport(false)}
                      >
                        <Icon name="file-export" />
                        {t('mods.exportPack')}
                      </Menu.Item>
                      {isSnapshot && (
                        <Menu.Item
                          className="menu-item"
                          disabled={locked}
                          onSelect={() => reviewExport(true)}
                        >
                          <Icon name="file-export" />
                          {t('mods.exportReferences')}
                        </Menu.Item>
                      )}
                    </>
                  )}
                  <Menu.Item
                    className="menu-item"
                    disabled={locked || (!draft.name.trim() && !draft.modIds.length)}
                    onSelect={() => void runAnalysis(false)}
                  >
                    <Icon name="search" />
                    {t('mods.analyze')}
                  </Menu.Item>
                  {deepAnalysis && (
                    <Menu.Item
                      className="menu-item"
                      disabled={locked || !draft.modIds.length}
                      onSelect={() => void runAnalysis(true)}
                    >
                      <Icon name="radar-2" />
                      {t(
                        stellaris
                          ? 'mods.deepAnalyzeStellaris'
                          : missions
                            ? 'mods.deepAnalyzeMissions'
                            : 'mods.deepAnalyze',
                      )}
                    </Menu.Item>
                  )}
                  {originalName && (
                    <>
                      <Menu.Item
                        className="menu-item"
                        disabled={locked || isDirty || !originalName}
                        onSelect={() => void refresh(true)}
                      >
                        <Icon name="checklist" />
                        {t('mods.checkPack')}
                      </Menu.Item>
                      <Menu.Item
                        className="menu-item"
                        disabled={locked || isDirty || !originalName}
                        onSelect={() =>
                          originalName &&
                          void perform(async () => {
                            setHistory(await modpackHistory(game, originalName))
                          })
                        }
                      >
                        <Icon name="history" />
                        {t('mods.history')}
                      </Menu.Item>
                      <Menu.Item
                        className="menu-item"
                        disabled={
                          locked ||
                          isDirty ||
                          !originalName ||
                          (missing > 0 &&
                            !(
                              isSnapshot &&
                              issues.length > 0 &&
                              issues.every((item) => item.status === 'recoverable')
                            ))
                        }
                        onSelect={() =>
                          originalName &&
                          window.confirm(t(cities ? 'mods.citiesLock' : 'mods.lockConfirm')) &&
                          void perform(async () => {
                            await lockModpack(game, originalName)
                            setData(await loadMods(game))
                            setHistory(await modpackHistory(game, originalName))
                            setStatus(t('mods.locked'))
                          })
                        }
                      >
                        <Icon name="lock" />
                        {t('mods.lockVersion')}
                      </Menu.Item>
                      <Menu.Separator />
                      <Menu.Item
                        className="menu-item danger"
                        onSelect={() => setConfirmDelete(true)}
                      >
                        <Icon name="trash" />
                        {t('common.delete')}
                      </Menu.Item>
                    </>
                  )}
                </DropdownContent>
              </Menu.Portal>
            </Menu.Root>
            <Btn
              onClick={() => (originalName ? void save() : openNaming('save'))}
              disabled={locked || !isDirty || (!originalName && !draft.modIds.length)}
            >
              {t('common.save')}
            </Btn>
            <Btn
              variant="primary"
              disabled={
                running || locked || isDirty || (missing > 0 && !isSnapshot) || !originalName
              }
              onClick={() =>
                originalName &&
                (!currentReport?.conflicts.some((conflict) => conflict.kind !== 'duplicate') ||
                  window.confirm(t('mods.conflictLaunchConfirm'))) &&
                onLaunch(originalName)
              }
            >
              <Icon name="player-play-filled" size={12} />
              {running ? t('home.running') : launching ? t('home.launching') : t('mods.launch')}
            </Btn>
          </div>
        )}
      </header>
      <ModalDialog
        open={!!sharing}
        icon="file-text"
        title={t('mods.shareTitle')}
        width={480}
        onClose={() => setSharing(null)}
        footer={
          <>
            <Btn onClick={() => setSharing(null)}>{t('common.cancel')}</Btn>
            <Btn
              variant="primary"
              disabled={locked}
              onClick={() => {
                if (!sharing) return
                setSharing(null)
                void perform(async () => {
                  if (
                    await exportModpack(
                      game,
                      sharing.revision.pack.name,
                      sharing.referencesOnly,
                      sharing.revision,
                    )
                  )
                    setStatus(t('mods.packExported'))
                })
              }}
            >
              {t('mods.exportPack')}
            </Btn>
          </>
        }
      >
        {sharing && (
          <div className="mods-comparison">
            <strong>
              {game} · {sharing.revision.pack.name}
            </strong>
            <div>
              {t('mods.shareCounts', {
                count: sharedIds.length,
                steam: sharedIds.filter((id) => id.startsWith('steam:')).length,
                paradox: sharedIds.filter((id) => id.startsWith('paradox:')).length,
                local: localIds.length,
              })}
            </div>
            <div>
              {t(
                sharing.revision.locks && !sharing.referencesOnly
                  ? 'mods.shareLocked'
                  : 'mods.shareRefs',
              )}
            </div>
            <div>{t('mods.packHint')}</div>
            {localIds.length > 0 && (
              <details open>
                <summary>{t('mods.shareLocal')}</summary>
                {localIds.map((id) => (
                  <div key={id}>
                    {modLabel(modById.get(id), id)} · {id}
                  </div>
                ))}
              </details>
            )}
          </div>
        )}
      </ModalDialog>
      <ModalDialog
        open={!!preview}
        icon="refresh"
        title={
          preview?.rollbackNumber !== undefined
            ? t('mods.restoreTitle', { number: preview.rollbackNumber })
            : t('mods.updateTitle', { name: preview?.current.pack.name ?? '' })
        }
        width={590}
        onClose={() => setPreview(null)}
        footer={
          <>
            <Btn onClick={() => setPreview(null)}>{t('common.cancel')}</Btn>
            {copyName !== null && (
              <Btn
                disabled={
                  locked ||
                  !copyName.trim() ||
                  data?.packs.some(
                    (pack) => pack.name.toLowerCase() === copyName.trim().toLowerCase(),
                  )
                }
                onClick={() => applyUpdate(true)}
              >
                {t('mods.importCopy')}
              </Btn>
            )}
            <Btn variant="primary" disabled={!changed || locked} onClick={() => applyUpdate()}>
              {t(
                preview?.rollbackNumber !== undefined ? 'mods.restoreConfirm' : 'mods.applyUpdate',
              )}
            </Btn>
          </>
        }
      >
        {preview && diff && (
          <div className="mods-comparison">
            {preview.rollbackNumber !== undefined && (
              <p>
                {t('mods.restoreHint', {
                  name: preview.candidate.name,
                  number: preview.current.number,
                })}
              </p>
            )}
            {copyName !== null && (
              <label className="mods-field">
                {t('mods.sameName')}
                <Input
                  maxLength={100}
                  value={copyName}
                  onChange={(event) => setCopyName(event.target.value)}
                />
              </label>
            )}
            {preview.rollbackNumber === undefined && (
              <strong>
                {t('mods.updateFrom', {
                  source: preview.candidate.name,
                  number: preview.current.number,
                })}
              </strong>
            )}
            <div>
              {t(preview.current.locks ? 'mods.locked' : 'mods.referencesOnly')} →{' '}
              {t(preview.locks ? 'mods.locked' : 'mods.referencesOnly')}
            </div>
            {(!preview.current.locks || !preview.locks) && (
              <p className="mods-notice">{t('mods.unknownVersion')}</p>
            )}
            <div>
              {t('mods.previewReady', {
                ready: preview.items.length - pendingItems.length,
                total: preview.items.length,
              })}
            </div>
            {!changed && <strong>{t('mods.samePack')}</strong>}
            {(
              [
                ['added', diff.added],
                ['removed', diff.removed],
                ['moved', diff.moved],
                ['contentChanged', diff.changed],
              ] as const
            ).map(
              ([key, ids]) =>
                ids.length > 0 && (
                  <details key={key} open={ids.length <= 5}>
                    <summary>
                      {t(`mods.${key}`)} · {ids.length}
                    </summary>
                    {ids.map((id) => (
                      <div key={id}>
                        {modById.get(id)?.name ?? id} {modById.has(id) && <small>{id}</small>}{' '}
                        {key === 'moved' && (
                          <strong>
                            {preview.current.pack.modIds.indexOf(id) + 1} →{' '}
                            {preview.candidate.modIds.indexOf(id) + 1}
                          </strong>
                        )}
                        {key === 'contentChanged' && (
                          <small>
                            {' '}
                            {preview.current.locks?.[id]} → {preview.locks?.[id]}
                          </small>
                        )}
                      </div>
                    ))}
                  </details>
                ),
            )}
            {pendingItems.length > 0 && (
              <details open>
                <summary>{t('mods.attention', { count: pendingItems.length })}</summary>
                {pendingItems.map((item) => (
                  <div key={item.id}>
                    {item.id} ·{' '}
                    {t(item.status === 'missing' ? 'mods.missingItem' : `mods.${item.status}`)}{' '}
                    {item.detail}
                  </div>
                ))}
              </details>
            )}
            <details>
              <summary>
                {t(cities ? 'mods.citiesSelection' : 'mods.newOrder')} ·{' '}
                {preview.candidate.modIds.length}
              </summary>
              <ol>
                {preview.candidate.modIds.map((id) => (
                  <li key={id}>{modById.get(id)?.name ?? id}</li>
                ))}
              </ol>
            </details>
            <p className="mods-notice">{t('mods.keepSelection')}</p>
          </div>
        )}
      </ModalDialog>
      <ModalDialog
        open={!!naming}
        icon="pencil"
        title={
          naming === 'rename'
            ? t('mods.edit')
            : naming === 'copy'
              ? t('mods.copy')
              : t('mods.newPack')
        }
        width={360}
        onClose={closeNaming}
        footer={
          <>
            <Btn onClick={closeNaming} disabled={busy}>
              {t('common.cancel')}
            </Btn>
            <Btn
              variant="primary"
              type="submit"
              form="mods-name"
              disabled={locked || !nameInput.trim()}
            >
              {t('common.save')}
            </Btn>
          </>
        }
      >
        <form
          id="mods-name"
          onSubmit={(event) => {
            event.preventDefault()
            if (!locked && nameInput.trim()) void save()
          }}
        >
          <label className="mods-field">
            {t('mods.name')}
            <Input
              ref={nameRef}
              value={nameInput}
              disabled={locked}
              maxLength={100}
              placeholder={t('mods.namePlaceholder')}
              onChange={(event) => setNameInput(event.target.value)}
            />
          </label>
          {error !== null && (
            <p role="alert" className="mods-error">
              {errorMessage(error)}
            </p>
          )}
        </form>
      </ModalDialog>
      {!naming && error === null && catalogError !== null && (
        <div className="mods-notice mods-error" role="alert">
          {errorMessage(catalogError)}
        </div>
      )}
      {!naming && error !== null && (
        <div className="mods-notice mods-error" role="alert">
          {errorMessage(error)}
        </div>
      )}
      {analyzing && (
        <div className="mods-panel-heading mods-analysis-loading" role="status">
          <LoadingBar label={t('common.loading')} width={240} />
          {progress
            ? t('mods.scanProgress', {
                mod: modById.get(progress.modId)?.name ?? progress.modId,
                files: progress.files,
                reused: progress.reused,
              })
            : t('mods.analyze')}
          {eventRequest.current && (
            <Btn size="sm" onClick={cancelScan}>
              {t('common.cancel')}
            </Btn>
          )}
        </div>
      )}
      {status && (
        <div className="mods-notice" role="status">
          {status}
        </div>
      )}
      {!data ? (
        busy ? (
          <div className="mods-skeleton" aria-busy="true">
            <SkeletonGroup shapes={['title', 'block']} />
            <SkeletonGroup shapes={['block', 'line', 'line', 'line', 'line']} />
          </div>
        ) : (
          <div className="mods-actions">
            <p className="mods-notice">{t('mods.unavailable')}</p>
            <Btn onClick={() => void refresh()}>
              <RefreshIcon busy={refreshing} />
              {t('mods.refresh')}
            </Btn>
          </div>
        )
      ) : (
        <>
          {!sourcesOnly && (
            <div className="mods-toolbar">
              <div className="mods-search-control">
                <Input
                  ref={searchRef}
                  className="mods-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('mods.search')}
                  aria-label={t('mods.search')}
                />
                {query && (
                  <IconButton
                    icon="x"
                    className="mods-search-clear"
                    tooltipSide="top"
                    label={t('mods.clearSearch')}
                    onClick={() => {
                      setQuery('')
                      searchRef.current?.focus()
                    }}
                  />
                )}
              </div>
              <div className="mods-utilities">
                <IconButton
                  icon="refresh"
                  tooltipSide="top"
                  label={t('mods.refresh')}
                  busy={refreshing}
                  onClick={() => void refresh()}
                  disabled={locked}
                />
                {data && (
                  <Btn
                    className="mods-add"
                    aria-expanded={showSources}
                    aria-controls="mods-sources"
                    onClick={() => {
                      setShowSources(!showSources)
                    }}
                  >
                    <Icon name="plus" />
                    {t('mods.addMods')}
                  </Btn>
                )}
              </div>
            </div>
          )}
          <div id="mods-sources" ref={sourcesRef} hidden={sourcesHidden} inert={!showSources}>
            <section className="mods-sources">
              <div className="mods-panel-heading">
                <h2>{t('mods.sources')}</h2>
              </div>
              <div className="mods-actions mods-source-controls">
                <Select<typeof source>
                  label={t('mods.sources')}
                  value={source}
                  disabled={locked}
                  options={(['local', 'steam', 'paradox'] as const)
                    .filter((key) => key !== 'paradox' || !cities)
                    .map((value) => ({ value, label: t(`mods.source.${value}`) }))}
                  onChange={(next) => {
                    setSource(next)
                    setSourceInput('')
                    setWorkshop(null)
                    setStatus('')
                  }}
                />
                <Input
                  className="mods-source-input"
                  aria-label={sourceLabel}
                  placeholder={sourceLabel}
                  value={sourceInput}
                  maxLength={source === 'steam' ? 2048 : 100}
                  disabled={locked}
                  onChange={(event) => {
                    setSourceInput(event.target.value)
                    setWorkshop(null)
                    setStatus('')
                  }}
                />
                {source !== 'local' && (
                  <Btn
                    disabled={locked}
                    onClick={() => void perform(() => openModPage(game, source))}
                  >
                    {t('mods.browse')}
                  </Btn>
                )}
                {source === 'steam' && (
                  <Btn
                    disabled={locked || !validOnlineId}
                    onClick={() =>
                      void perform(async () => setWorkshop(await lookupWorkshop(game, onlineId)))
                    }
                  >
                    {t('mods.lookup')}
                  </Btn>
                )}
                {source === 'paradox' && validOnlineId && sourceButton(`paradox:${onlineId}`)}
                {source !== 'steam' && (
                  <>
                    <Btn
                      disabled={locked || (source === 'paradox' && !validOnlineId)}
                      onClick={() => install('folder')}
                    >
                      {t('mods.importFolder')}
                    </Btn>
                    <Btn
                      disabled={locked || (source === 'paradox' && !validOnlineId)}
                      onClick={() => install('zip')}
                    >
                      {t('mods.importZip')}
                    </Btn>
                  </>
                )}
                {!sourcesOnly && source === 'paradox' && (
                  <Btn
                    disabled={locked || !validOnlineId || enabled.has(`paradox:${onlineId}`)}
                    onClick={() => addReference(`paradox:${onlineId}`)}
                  >
                    {t('mods.addReference')}
                  </Btn>
                )}
              </div>
              <p className="mods-notice">
                {t(
                  source === 'steam' && !data.canSubscribe
                    ? 'mods.workshopExternal'
                    : cities && source === 'local'
                      ? 'mods.citiesLocal'
                      : `mods.sourceHint.${source}`,
                )}
              </p>
              <p className="mods-directory" title={data.dataDirectory}>
                {data.dataDirectory}
              </p>
              {source === 'steam' && workshop && (
                <div className="mods-actions mods-source-result">
                  <strong title={workshop.title}>
                    {modDisplayName('steam:' + workshop.id, workshop.title, locale)}
                  </strong>
                  {sourceButton(`steam:${workshop.id}`, false, 'lookup')}
                  {!sourcesOnly && (
                    <Btn
                      disabled={locked || enabled.has(`steam:${workshop.id}`)}
                      onClick={() => addReference(`steam:${workshop.id}`)}
                    >
                      {t('mods.addReference')}
                    </Btn>
                  )}
                </div>
              )}
            </section>
          </div>
          {data.warnings.length > 0 && (
            <details className="mods-notice">
              <summary>{t('mods.scanWarnings', { count: data.warnings.length })}</summary>
              <ul>
                {data.warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
          <section className="mods-editor" hidden={sourcesOnly}>
            {checking && !isDirty && (checkBusy || checks) && (
              <div className="mods-notice mods-check" aria-live="polite">
                <div className="mods-check-row">
                  <strong>{t(isSnapshot ? 'mods.checkLocked' : 'mods.checkLocal')}</strong>
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={locked || checkBusy}
                    onClick={() => void refresh(true)}
                  >
                    {t('mods.recheck')}
                  </Btn>
                  <Btn
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setChecking(false)
                      setChecked(null)
                    }}
                  >
                    {t('common.close')}
                  </Btn>
                </div>
                {checkBusy ? (
                  <LoadingBar label={t('common.loading')} width={240} />
                ) : (
                  checks && (
                    <>
                      <p>
                        {t('mods.checkSummary', {
                          ready: checks.length - issues.length,
                          total: checks.length,
                          pending: issues.length - unknown,
                          unknown,
                        })}
                      </p>
                      {revision && trackable.length > 0 && (
                        <div className="mods-panel-heading">
                          <Btn
                            disabled={locked || isDirty}
                            onClick={() =>
                              void perform(async () => {
                                const result = await trackMissing(
                                  game,
                                  draft,
                                  revision,
                                  trackable.map((item) => item.id),
                                )
                                setData(await loadMods(game))
                                setStatus(t('mods.batchResult', result))
                              })
                            }
                          >
                            {t('mods.trackAll', { count: trackable.length })}
                          </Btn>
                          <small>{t('mods.trackingOnly')}</small>
                        </div>
                      )}
                      {issues.map((item) => (
                        <div key={item.id} className="mods-check-row">
                          <div>
                            <strong>{modLabel(modById.get(item.id), item.id)}</strong>
                            <div>
                              {t(
                                item.status === 'missing'
                                  ? 'mods.missingItem'
                                  : `mods.${item.status}`,
                              )}
                            </div>
                            {item.status === 'missing' && item.id.startsWith('steam:') && (
                              <small>
                                {t(
                                  item.subscribed === true
                                    ? 'mods.waitingInstall'
                                    : item.subscribed === false
                                      ? 'mods.notSubscribed'
                                      : 'mods.subscriptionUnknown',
                                )}{' '}
                                {item.subscriptionError}
                              </small>
                            )}
                            {item.detail && <small>{item.detail}</small>}
                            {item.expected && (
                              <div>
                                <small>
                                  {t('mods.expectedHash')} {item.expected}
                                </small>
                              </div>
                            )}
                            {item.actual && (
                              <div>
                                <small>
                                  {t('mods.actualHash')} {item.actual}
                                </small>
                              </div>
                            )}
                          </div>
                          {item.status === 'missing' &&
                            (item.id.startsWith('local:') ? (
                              <Btn
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setSource('local')
                                  setSourceInput(
                                    item.id.slice(6).replace(/^msl_local_|\.mod$/g, ''),
                                  )
                                  setShowSources(true)
                                }}
                              >
                                {t('mods.importLocal')}
                              </Btn>
                            ) : (
                              sourceButton(item.id, !!item.taskId)
                            ))}
                        </div>
                      ))}
                    </>
                  )
                )}
              </div>
            )}
            {report && !currentReport && <p className="mods-notice">{t('mods.analysisStale')}</p>}
            {currentReport && (
              <div className="mods-notice">
                <div className="mods-panel-heading">
                  <h2>{t('mods.analysis')}</h2>
                  <Btn
                    size="sm"
                    disabled={locked}
                    onClick={() => void runAnalysis(!!currentReport.events, true)}
                  >
                    {t('mods.fullScan')}
                  </Btn>
                </div>
                {progress && (
                  <p>{t('mods.scanTotals', { files: progress.files, reused: progress.reused })}</p>
                )}
                <p>
                  {t('mods.analysisCounts', {
                    dependencies: currentReport.issues.length,
                    conflicts: currentReport.conflicts.length,
                  })}
                </p>
                {currentReport.events && (
                  <EventReport report={currentReport.events} mods={modById} />
                )}
                {currentReport.focuses && (
                  <EventReport
                    focus
                    missions={missions}
                    report={currentReport.focuses}
                    mods={modById}
                  />
                )}
                {currentReport.localisation && (
                  <EventReport localisation report={currentReport.localisation} mods={modById} />
                )}
                {currentReport.orderChanges.length > 0 && (
                  <details>
                    <summary>
                      {t('mods.orderChanges', { count: currentReport.orderChanges.length })}
                    </summary>
                    {currentReport.orderChanges.map(([before, after], i) => (
                      <p key={i}>
                        {modById.get(before)?.name ?? before} → {modById.get(after)?.name ?? after}
                      </p>
                    ))}
                  </details>
                )}
                {currentReport.suggestedOrder &&
                  JSON.stringify(currentReport.suggestedOrder) !== JSON.stringify(draft.modIds) && (
                    <Btn
                      disabled={locked}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          modIds: [...currentReport.suggestedOrder!],
                        }))
                      }
                    >
                      {t('mods.applyOrder')}
                    </Btn>
                  )}
                <ul className="mods-list">
                  {currentReport.issues.map((issue, index) => (
                    <li className="mods-row" key={index}>
                      <span className="mods-row-label">
                        <strong>{t(`mods.dependency.${issue.kind}`)}</strong>
                        <span>
                          {modById.get(issue.modId)?.name ?? issue.modId}
                          {issue.dependency && ` · ${issue.dependency}`}
                        </span>
                        {issue.candidates.length > 0 && (
                          <small>{issue.candidates.join(', ')}</small>
                        )}
                        {issue.kind === 'ambiguous' &&
                          issue.candidates
                            .filter((id) => !enabled.has(id) && modById.get(id)?.isAvailable)
                            .map((id) => (
                              <Btn
                                key={id}
                                size="sm"
                                disabled={locked}
                                onClick={() => addReference(id)}
                              >
                                {t('mods.selectDependency', { id })}
                              </Btn>
                            ))}
                      </span>
                    </li>
                  ))}
                  {currentReport.conflicts.map((conflict, index) => (
                    <li className="mods-row" key={index}>
                      <span className="mods-row-label">
                        <strong>
                          <span className="mods-severity" data-level={conflict.severity}>
                            {t(`mods.severity.${conflict.severity}`)}
                          </span>{' '}
                          {t(`mods.conflict.${conflict.kind}`)} · {conflict.path}
                        </strong>
                        <span>
                          {conflict.modIds.map((id) => modById.get(id)?.name ?? id).join(' → ')}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {currentReport.warnings.length > 0 && (
                  <details>
                    <summary>{t('mods.analysisIncomplete')}</summary>
                    <ul>
                      {currentReport.warnings.map((warning, i) => (
                        <li key={i}>{warning}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
            {history && (
              <div className="mods-notice">
                <h2>{t('mods.history')}</h2>
                <ul className="mods-list">
                  {[...history].reverse().map((revision) => (
                    <li className="mods-row" key={revision.number}>
                      <span className="mods-row-label">
                        <strong>
                          #{revision.number} · {revision.pack.name}
                        </strong>
                        <span className="mods-pack-state">
                          {revision.timestamp
                            ? new Date(revision.timestamp).toLocaleString()
                            : t('mods.initialRevision')}{' '}
                          · {t('mods.count', { count: revision.pack.modIds.length })} ·{' '}
                          {t(revision.locks ? 'mods.locked' : 'mods.referencesOnly')}
                        </span>
                        {revision.number > 1 &&
                          (() => {
                            const previous = history.find(
                              (item) => item.number === revision.number - 1,
                            )
                            if (!previous) return null
                            const added = revision.pack.modIds.filter(
                              (id) => !previous.pack.modIds.includes(id),
                            ).length
                            const removed = previous.pack.modIds.filter(
                              (id) => !revision.pack.modIds.includes(id),
                            ).length
                            const changed = revision.pack.modIds.filter(
                              (id) =>
                                previous.locks?.[id] &&
                                revision.locks?.[id] &&
                                previous.locks[id] !== revision.locks[id],
                            ).length
                            return (
                              <span className="mods-pack-state">
                                {t('mods.revisionDiff', { added, removed, changed })}
                                {!added &&
                                  !removed &&
                                  JSON.stringify(previous.pack.modIds) !==
                                    JSON.stringify(revision.pack.modIds) &&
                                  ` · ${t('mods.orderChanged')}`}
                              </span>
                            )
                          })()}
                      </span>
                      <Btn
                        size="sm"
                        disabled={locked || isDirty || revision.number === history.at(-1)?.number}
                        onClick={() =>
                          originalName &&
                          void perform(async () => {
                            const result = await previewRollback(
                              game,
                              originalName,
                              revision.number,
                            )
                            setCopyName(null)
                            setPreview({ ...result, rollbackNumber: revision.number })
                          })
                        }
                      >
                        {t('mods.rollback')}
                      </Btn>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {confirmDelete && (
              <div className="mods-notice mods-actions">
                <DeleteMark ref={deleteMark} />
                <span>{t('mods.deleteConfirm', { name: originalName ?? '' })}</span>
                <Btn variant="danger" size="sm" disabled={locked} onClick={() => void remove()}>
                  {t('common.confirm')}
                </Btn>
                <Btn size="sm" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  {t('common.cancel')}
                </Btn>
              </div>
            )}
            {missing > 0 && !isSnapshot && (!checking || isDirty) && (
              <div className="mods-notice">{t('mods.missingCount', { count: missing })}</div>
            )}
          </section>

          {!sourcesOnly && (
            <div className="mods-catalog mods-columns" ref={listRef}>
              <section className="mods-installed">
                <h2 className="mods-group">
                  {t('mods.availableMods')}
                  <Count value={visibleIds.length} />
                </h2>
                {!visibleIds.length && (
                  <p ref={revealEmpty} className="mods-empty">
                    {t(
                      query
                        ? 'mods.noMatches'
                        : data.mods.length
                          ? 'mods.allAdded'
                          : 'mods.noInstalled',
                    )}
                  </p>
                )}
                <ul className="mods-list">
                  {visibleIds.map((id) => {
                    const mod = modById.get(id)
                    const name = mod?.name ?? modDisplayName(id, id, locale)
                    return (
                      <li className="mods-row mods-item" key={id} data-layout-key={id}>
                        {modLabel(mod, id)}
                        <div className="mods-item-actions">
                          {sourceButton(id, false, 'menu')}
                          <IconButton
                            icon="plus"
                            tooltipSide="top"
                            label={t('mods.addToPack', { name })}
                            disabled={locked || !mod?.isAvailable}
                            onClick={() => toggle(id)}
                          />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
              <section className="mods-enabled">
                <h2 className="mods-group">
                  {t(cities ? 'mods.citiesSelection' : 'mods.enabled')}
                  <Count value={draft.modIds.length} />
                  {data.canSubscribe && missingSteam.length > 0 && (
                    <Btn
                      size="sm"
                      variant="ghost"
                      disabled={locked || !choices.length}
                      onClick={() => {
                        queue.add(choices)
                        queue.setOpen(true)
                      }}
                    >
                      <Icon name="download" />
                      {choices.length
                        ? t('workshop.fill', { count: choices.length })
                        : t('workshop.waiting')}
                    </Btn>
                  )}
                </h2>
                {draft.modIds.length === 0 && (
                  <p ref={revealEmpty} className="mods-empty">
                    {t(cities ? 'mods.citiesEmpty' : 'mods.noEnabled')}
                  </p>
                )}
                <ol className="mods-list" role="list">
                  {draft.modIds.map((id, index) => (
                    <li
                      className="mods-row mods-item"
                      key={id}
                      data-layout-key={id}
                      data-moving={draggedId === id || undefined}
                      draggable={!cities && !locked}
                      onDragStart={(event) => {
                        setDraggedId(id)
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', id)
                      }}
                      onDragEnd={() => {
                        listRef.current?.querySelector('.mods-drop')?.classList.remove('mods-drop')
                        setDraggedId(null)
                      }}
                      onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                          event.currentTarget.classList.remove('mods-drop')
                      }}
                      onDragOver={(event) => {
                        if (!draggedId || locked) return
                        event.preventDefault()
                        if (draggedId !== id) event.currentTarget.classList.add('mods-drop')
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        event.currentTarget.classList.remove('mods-drop')
                        if (draggedId && !locked) move(draggedId, index)
                        setDraggedId(null)
                      }}
                    >
                      <div className="mods-item-heading">
                        {!cities && (
                          <span className="mods-order" title={t('mods.dragOrder')}>
                            {index + 1}
                          </span>
                        )}
                        {modLabel(modById.get(id), id)}
                      </div>
                      <div className="mods-item-actions">
                        {sourceButton(id, false, 'menu')}
                        {!cities && (
                          <>
                            <IconButton
                              icon="arrow-up"
                              tooltipSide="top"
                              label={t('mods.up')}
                              disabled={locked || index === 0}
                              onClick={() => move(id, index - 1)}
                            />
                            <IconButton
                              icon="arrow-down"
                              tooltipSide="top"
                              label={t('mods.down')}
                              disabled={locked || index === draft.modIds.length - 1}
                              onClick={() => move(id, index + 1)}
                            />
                          </>
                        )}
                        <IconButton
                          icon="x"
                          tooltipSide="top"
                          disabled={locked}
                          label={t('mods.removeFromPack', {
                            name: modById.get(id)?.name ?? id,
                          })}
                          onClick={() => toggle(id)}
                        />
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            </div>
          )}
        </>
      )}
      {data?.canSubscribe && (
        <InstallList
          queue={queue}
          game={game}
          errorMessage={errorMessage}
          locked={locked}
          installed={modById}
          onSubscribed={(ids) => {
            setSubscribedIds(new Set(ids))
            setChecked(
              (prev) =>
                prev && {
                  ...prev,
                  items: prev.items.map((item) =>
                    item.id.startsWith('steam:') && ids.includes(item.id.slice(6))
                      ? { ...item, subscribed: true, subscriptionError: undefined }
                      : item,
                  ),
                },
            )
          }}
        />
      )}
    </section>
  )
}
