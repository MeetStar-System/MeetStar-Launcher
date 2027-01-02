import { useModErrorNotice } from './useModErrorNotice'
import PackEmpty from './PackEmpty'
import { watchModFiles } from '../../api/modFiles'
import FloatingActionBar from '../../components/ui/FloatingActionBar'
import { batchMods } from './batchMods'
import Checkbox from '../../components/ui/Checkbox'
import Collections from './Collections'
import SearchInput from '../../components/ui/SearchInput'
import IconButton from '../../components/ui/IconButton'
import LoadingBar from '../../components/ui/LoadingBar'
import { notify } from '../../components/ui/toast'
import Segmented from '../../components/ui/Segmented'
import Select from '../../components/ui/Select'
import InstallList from './InstallList'
import { useModFilter } from './modFilters'
import { useInstallQueue } from './installQueue'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import DropdownContent from '../../components/ui/DropdownContent'
import * as Dialog from '@radix-ui/react-dialog'
import {
  revealEmpty,
  useLayoutMotion,
  useForceMountPresence,
  useGameTabMotion,
  useChangeTween,
  playEnter,
  playDeleteMark,
  playDialogAction,
  transitionDetail,
  transitionWorkshop,
  transitionModsTab,
} from '../../motion'
import ModalDialog from '../../components/ui/ModalDialog'
import Switch from '../../components/ui/Switch'
import {
  readActiveMods,
  importModpack,
  reorderActiveMods,
  applyMods,
  steamSubscriptions,
  toggleActiveMod,
  openModPage,
  openModFolder,
  removeMod,
  subscribeMod,
  type ActiveMods,
  type WorkshopItem,
} from '../../api/mods'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import { modDisplayName, modSearchText } from '../../i18n/modNames'
import { useLocale } from '../../i18n/react'
import ModIcon from '../../components/ModIcon'
import SteamWorkshop from './SteamWorkshop'
import AddModsDialog from './AddModsDialog'
import ModsView, { type ModsViewProps, type EditorTarget } from './ModsView'

type Tab = 'mods' | 'enabled' | 'packs' | 'collections' | 'workshop'
type Props = ModsViewProps & { onLaunchCurrent: () => void }

/** 首页只显示游戏实际配置。退出编辑器时重新读取，避免草稿替换当前状态。 */
export default function ActiveModsView({ onLaunchCurrent, ...props }: Props) {
  const [editing, setEditing] = useState<EditorTarget | null>(null)
  const [tab, setTab] = useState<Tab>('mods')
  if (editing) return <ModsView {...props} target={editing} onBack={() => setEditing(null)} />
  return (
    <CurrentMods
      key={props.game}
      cities={props.cities}
      game={props.game}
      tab={tab}
      onTab={setTab}
      launching={props.launching}
      running={props.running}
      onBack={props.onBack}
      onEdit={setEditing}
      onLaunch={onLaunchCurrent}
      errorMessage={props.errorMessage}
    />
  )
}

function localWorkshopId(id: string | null | undefined): string | undefined {
  return /^local:msl_local_steam_([1-9][0-9]{0,19})(?:_[0-9]+)?(?:\.mod)?$/.exec(id ?? '')?.[1]
}

function CurrentMods({
  cities,
  game,
  launching,
  running,
  onBack,
  onEdit,
  tab,
  onTab: selectTab,
  onLaunch,
  errorMessage,
}: Pick<ModsViewProps, 'cities' | 'game' | 'launching' | 'running' | 'onBack' | 'errorMessage'> & {
  onEdit: (target: EditorTarget) => void
  tab: Tab
  onTab: (tab: Tab) => void
  onLaunch: () => void
}) {
  const { t, locale } = useLocale()
  const [collectionActions, setCollectionActions] = useState<HTMLDivElement | null>(null)
  const [exportPack, setExportPack] = useState<string>()
  const [batch, setBatch] = useState(false)
  const [progress, setProgress] = useState<string>()
  const [chosen, setChosen] = useState<string[]>([])
  const [batchHidden, batchRef] = useForceMountPresence(batch, 'pop')
  const browsing = tab === 'mods' || tab === 'enabled'
  const packsOpen = tab === 'packs'
  const workshopOpen = tab === 'workshop'
  const [workshopDetail, setWorkshopDetail] = useState<WorkshopItem | null>(null)
  const [removal, setRemoval] = useState<{
    targets?: string[]
    id: string
    name: string
    steam: boolean
    available: boolean
    known: string[]
    cache: string
  } | null>(null)
  const [keepLocal, setKeepLocal] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const addTrigger = useRef<HTMLButtonElement>(null)
  const [source, setSource] = useModFilter(game, 'source')
  const [detail, setDetail] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const drag = useRef<{ index: number; known: string[] } | null>(null)
  const panel = useRef<HTMLElement>(null)
  const onTab = useCallback(
    (next: Tab) => {
      if (next !== tab) {
        setChosen([])
        setBatch(false)
        if (next !== 'collections') setExportPack(undefined)
      }
      const sameTools = browsing && (next === 'mods' || next === 'enabled')
      const change = next === tab ? 'none' : sameTools ? 'content' : 'tools'
      transitionModsTab(panel.current, change, () => selectTab(next))
    },
    [panel, tab, browsing, selectTab],
  )
  const closeWorkshopDetail = useCallback(() => {
    const origin = panel.current?.querySelector<HTMLElement>('[data-workshop-origin]')
    transitionWorkshop(origin, () => setWorkshopDetail(null))
  }, [panel])
  const queue = useInstallQueue(game)
  const [query, setQuery] = useModFilter(game, 'query')
  const [synced, setSynced] = useState<{ cache: string; ids: string[] } | null>(null)
  const [active, setActive] = useState<ActiveMods | null>(null)
  const page = useGameTabMotion(
    active ? ['mods', 'enabled', 'packs', 'collections', 'workshop'].indexOf(tab) : null,
  )
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const packLayout = useLayoutMotion(
    !!active && packsOpen,
    '.mods-pack-card[data-layout-key]',
    Infinity,
    true,
  )
  const layout = useLayoutMotion(
    !!active && browsing,
    '.mods-item[data-layout-key]',
    Infinity,
    true,
  )
  const [error, setError] = useState<unknown>(null)
  const [applyError, setApplyError] = useState<unknown>(null)
  useModErrorNotice(game, error == null ? null : errorMessage(error))
  useModErrorNotice(game, applyError == null ? null : errorMessage(applyError))
  const [busy, setBusy] = useState(false)
  const [manualRefresh, setManualRefresh] = useState(false)
  const completeRefresh = useEffectEvent((success: boolean) => {
    if (!manualRefresh) return
    if (success) notify(t('toast.modsRefreshed'))
    setManualRefresh(false)
  })
  const [generation, setGeneration] = useState(0)
  const deleteMark = useRef<SVGSVGElement>(null)
  const unlinkMark = useRef<HTMLSpanElement>(null)
  const applying = useRef(false)
  useEffect(() => {
    if (busy || removal) return
    let disposed = false
    let pending = false
    let queued = false
    async function read() {
      if (disposed || document.hidden || applying.current) return
      if (pending) {
        queued = true
        return
      }
      pending = true
      try {
        // 工坊更新可沿用旧订阅 ID，目录事件必须重新读取安装内容。
        const result = await readActiveMods(game, undefined)
        if (disposed || applying.current) return
        if (result) {
          setSynced((previous) =>
            previous?.cache === JSON.stringify(result.subscriptions) ? previous : null,
          )
          setActive(result)
        }
        completeRefresh(true)
        setError(null)
      } catch (reason) {
        if (!disposed && !applying.current) {
          completeRefresh(false)
          setActive(null)
          setError(reason)
        }
      } finally {
        pending = false
        if (queued && !disposed) {
          queued = false
          void read()
        }
      }
    }
    const reload = () => void read()
    const unwatch = watchModFiles([game], (change) => {
      if (change.active) reload()
    })
    reload()
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    return () => {
      disposed = true
      unwatch()
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [game, busy, generation, removal])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        removal ||
        document.querySelector('.mods-detail, .dialog:not([hidden])') ||
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('.mods-menu[data-state="open"]')
      )
        return
      event.preventDefault()
      if (!applying.current) {
        if (workshopDetail) closeWorkshopDetail()
        else if (tab !== 'mods') onTab('mods')
        else onBack()
      }
    }
    document.body.addEventListener('keydown', escape)
    return () => document.body.removeEventListener('keydown', escape)
  }, [onBack, removal, tab, onTab, workshopDetail, closeWorkshopDetail])

  async function perform(action: () => Promise<void>) {
    if (applying.current) return
    applying.current = true
    setBusy(true)
    setApplyError(null)
    try {
      await action()
    } catch (reason) {
      setApplyError(reason)
    } finally {
      applying.current = false
      setBusy(false)
      setGeneration((n) => n + 1)
    }
  }

  async function runBatch(
    targets: string[],
    action: 'enable' | 'disable' | 'remove',
    copy = false,
  ) {
    let count = 0
    setProgress('0 / ' + targets.length)
    try {
      await batchMods(game, targets, known, action, copy, (id, ids) => {
        count++
        setProgress(count + ' / ' + targets.length)
        setChosen((prev) => prev.filter((value) => value !== id))
        if (ids) setSynced({ cache: JSON.stringify(active?.subscriptions), ids })
      })
    } catch (reason) {
      setRemoval(null)
      notify(t('workspace.remaining', { count }) + ' · ' + targets.slice(count).join(', '), {
        tone: 'error',
      })
      throw reason
    } finally {
      setProgress(undefined)
    }
  }
  function confirmRemoval() {
    if (!removal || busy || launching || (removal.targets && running)) return
    void perform(async () => {
      if (removal.targets) await runBatch(removal.targets, 'remove', removal.steam && keepLocal)
      else {
        const ids = await removeMod(game, removal.id, removal.known, removal.steam && keepLocal)
        if (ids) setSynced({ cache: removal.cache, ids })
      }
      if (removal.steam) await playDialogAction(unlinkMark.current, 'unlink')
      else await playDeleteMark(deleteMark.current)
      setRemoval(null)
    })
  }

  function apply(name: string) {
    if (name || window.confirm(t('mods.confirmDisable')))
      void perform(async () => {
        await applyMods(game, name)
        onTab('mods')
      })
  }

  const subscriptions = synced?.ids ?? active?.subscriptions
  const subscribed = new Set(subscriptions?.map((id) => 'steam:' + id))
  const installed = new Map(active?.mods.map((mod) => [mod.id, mod]))
  const enabled = new Set(active?.entries.map((entry) => entry.id))
  const names = active?.workshopNames ?? {}
  const copies = new Set(active?.mods.map((mod) => localWorkshopId(mod.id)))
  const workshopRows = new Set(cities ? [] : subscribed)
  for (const key of Object.keys(names)) {
    const id = 'steam:' + key
    if (subscribed.has(id) || !copies.has(key)) workshopRows.add(id)
  }
  const allRows = active
    ? [
        ...active.entries.map((entry, index) => ({
          id: entry.id,
          reference: entry.reference,
          name: entry.name || entry.reference,
          available: entry.available,
          index,
        })),
        ...active.mods
          .filter(
            (mod) =>
              !enabled.has(mod.id) &&
              (mod.isAvailable ||
                mod.source !== 'steam' ||
                workshopRows.has(mod.id) ||
                !subscriptions),
          )
          .map((mod) => ({
            id: mod.id,
            reference: mod.id,
            name: mod.name,
            available: mod.isAvailable,
            index: -1,
          })),
        ...Array.from(workshopRows)
          .filter((id) => !installed.has(id) && !enabled.has(id))
          .map((id) => ({
            id,
            reference: id,
            name: names[id.slice(6)] ?? id,
            available: false,
            index: -1,
          })),
      ]
    : []
  // 在筛选前分配重复引用的序号，筛选或拖动其他模组时保留图标和抽屉身份。
  const occurrences = new Map<string, number>()
  const rows = allRows
    .map((row) => {
      const identity = row.id ?? row.reference
      const occurrence = occurrences.get(identity) ?? 0
      occurrences.set(identity, occurrence + 1)
      return { ...row, key: JSON.stringify([identity, occurrence]) }
    })
    .filter((row) => {
      const provider = row.id && (installed.get(row.id)?.source ?? row.id.split(':')[0])
      return (
        (tab !== 'enabled' || row.index >= 0) &&
        (!source ||
          source === provider ||
          source === ((row.id && installed.get(row.id)?.compatibility) || 'unknown')) &&
        [modSearchText(row.id, row.name), row.reference].some((text) =>
          text?.toLowerCase().includes(query.trim().toLowerCase()),
        )
      )
    })
  // 筛选或外部配置变化移除当前行后，恢复列表时不再自动打开旧详情。
  if (detail !== null && !rows.some((row) => row.key === detail)) setDetail(null)
  const known = active?.entries.map((entry) => entry.reference) ?? []
  const canSort = !cities && !query.trim() && !source && known.length > 1
  function move(from: number, to: number, snapshot = known) {
    if (!canSort || from === to || locked || JSON.stringify(snapshot) !== JSON.stringify(known))
      return
    const order = known.map((_, i) => i)
    order.splice(to, 0, ...order.splice(from, 1))
    void perform(() => reorderActiveMods(game, snapshot, order))
  }
  const selection = active?.entries.flatMap((entry) => (entry.id ? [entry.id] : [])) ?? []
  const invalidSelection = new Set(selection).size !== known.length
  const locked = busy || launching
  const match = active?.packs.find((pack) => pack.matches)
  const packLabel = active ? (match?.name ?? t('mods.customActive')) : null
  const packLabelRef = useChangeTween<HTMLSpanElement>(packLabel, (el) => playEnter(el, 'rise'))
  const eligible = Array.from(
    new Set(
      rows.flatMap((row) =>
        row.available && row.id && installed.get(row.id)?.isAvailable ? [row.id] : [],
      ),
    ),
  )
  const selectedIds = new Set(chosen)
  const targets = eligible.filter((id) => selectedIds.has(id))
  if (active && !busy && targets.length !== chosen.length) setChosen(targets)
  const toEnable = targets.filter((id) => !enabled.has(id))
  const counts = new Map<string, number>()
  for (const id of selection) counts.set(id, (counts.get(id) ?? 0) + 1)
  const toDisable = targets.filter((id) => counts.get(id) === 1)
  const toDelete = targets.filter((id) => ['local', 'paradox'].includes(installed.get(id)!.source))
  const toUnsubscribe = targets.filter((id) => active?.canUnsubscribe && subscribed.has(id))
  function askRemoval(ids: string[], steam: boolean) {
    if (!active || !ids.length) return
    setKeepLocal(steam)
    setRemoval({
      id: ids[0],
      name: t('workspace.selected', { count: ids.length }),
      targets: ids,
      steam,
      available: true,
      known,
      cache: JSON.stringify(active.subscriptions),
    })
  }
  const batchLocked = locked || running
  const items =
    active &&
    browsing &&
    rows.map((row) => {
      const { id, index, available, reference } = row
      const key = row.key
      const name = modDisplayName(id, row.name, locale)
      const checked = index >= 0
      const mod = id ? installed.get(id) : undefined
      const isSubscribed = id && subscribed.has(id)
      const pending = isSubscribed && !available
      const [provider, itemId] = id?.split(':') ?? []
      const original = localWorkshopId(id)
      const workshopId = original ?? (provider === 'steam' ? itemId : undefined)
      const canResubscribe =
        active.canUnsubscribe &&
        workshopId &&
        !subscribed.has('steam:' + workshopId) &&
        (original || subscriptions || names[workshopId])
      function openDetail(button: HTMLButtonElement) {
        trigger.current = button
        transitionDetail(button.closest('li')!, () => setDetail(key))
      }
      const control = (
        <Switch
          label={t('mods.enableInGame', { name })}
          checked={checked}
          disabled={locked || (!checked && (!available || !id))}
          onCheckedChange={() =>
            void perform(() =>
              toggleActiveMod(game, known, checked ? { disableIndex: index } : { enableId: id! }),
            )
          }
        />
      )
      const selectable = !!id && available && mod?.isAvailable && !batchLocked
      const marked = !!id && selectedIds.has(id)
      function toggleSelection() {
        if (!id || !selectable) return
        setChosen(marked ? chosen.filter((key) => key !== id) : [...chosen, id])
      }
      const sortable = !batch && checked && canSort && !locked
      const draggable = !batch && sortable && tab === 'enabled'
      const drawer = detail === key && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) {
              const origin = trigger.current?.closest('li')
              if (origin) transitionDetail(origin, () => setDetail(null))
              else setDetail(null)
            }
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay className="mods-detail-shade" />
            <Dialog.Content
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                trigger.current?.focus({ preventScroll: true })
              }}
              className="mods-detail"
            >
              <div className="mods-detail-head">
                <strong>{t('mods.modDetails')}</strong>
                <Dialog.Close className="icon-btn" aria-label={t('common.close')}>
                  <Icon name="x" />
                </Dialog.Close>
              </div>
              <ModIcon mod={mod} name={name} />
              <Dialog.Title>{name}</Dialog.Title>
              <Dialog.Description className="selectable">{reference}</Dialog.Description>
              {mod?.version && <p>{mod.version}</p>}
              {mod?.compatibility === 'mismatch' && (
                <p className="danger">{t('mods.compatibility.mismatch')}</p>
              )}
              {mod?.supportedVersion && (
                <p>{t('mods.supportedVersion', { version: mod.supportedVersion })}</p>
              )}
              <div className="mods-detail-head">
                {t('mods.enableInGame', { name })}
                {control}
              </div>
              {isSubscribed && <p>{t('mods.subscribed')}</p>}
              {checked && !cities && (
                <div className="mods-item-actions">
                  {t('mods.enabled')} · {index + 1}
                  <IconButton
                    icon="arrow-up"
                    tooltipSide="top"
                    label={t('mods.up')}
                    disabled={!sortable || index === 0}
                    onClick={() => move(index, index - 1)}
                  />
                  <IconButton
                    icon="arrow-down"
                    tooltipSide="top"
                    label={t('mods.down')}
                    disabled={!sortable || index === known.length - 1}
                    onClick={() => move(index, index + 1)}
                  />
                </div>
              )}
              {applyError != null && <p role="alert">{errorMessage(applyError)}</p>}
              {id && available && (
                <Menu.Root>
                  <Menu.Trigger disabled={locked} className="btn mods-add-to-pack">
                    <Icon name="plus" />
                    {t('mods.addToExisting')}
                  </Menu.Trigger>
                  <Menu.Portal>
                    <DropdownContent className="menu mods-menu" sideOffset={5}>
                      {active.packs.map((pack) => (
                        <Menu.Item
                          key={pack.name}
                          className="menu-item"
                          onSelect={() => onEdit({ name: pack.name, appendId: id })}
                        >
                          {pack.name}
                        </Menu.Item>
                      ))}
                      <Menu.Item className="menu-item" onSelect={() => onEdit({ ids: [id] })}>
                        <Icon name="plus" />
                        {t('mods.newPack')}
                      </Menu.Item>
                    </DropdownContent>
                  </Menu.Portal>
                </Menu.Root>
              )}
              <div className="mods-detail-actions">
                {(provider === 'steam' || provider === 'paradox') && itemId && (
                  <IconButton
                    icon="external-link"
                    tooltipSide="top"
                    label={t(provider === 'steam' ? 'mods.viewWorkshop' : 'mods.openPage')}
                    disabled={locked}
                    onClick={() => void openModPage(game, provider, itemId).catch(setApplyError)}
                  />
                )}
                {canResubscribe && workshopId && (
                  <Btn
                    disabled={locked}
                    onClick={() =>
                      void perform(async () => {
                        const ids = await subscribeMod(game, workshopId)
                        queue.remove(workshopId)
                        setSynced({
                          cache: JSON.stringify(active.subscriptions),
                          ids,
                        })
                      })
                    }
                  >
                    {t('mods.resubscribe')}
                  </Btn>
                )}
                {id && mod?.isAvailable && (
                  <IconButton
                    icon="folder"
                    tooltipSide="top"
                    label={t('mods.openFolder')}
                    disabled={locked}
                    onClick={() => void openModFolder(game, id).catch(setApplyError)}
                  />
                )}
                {id &&
                  ((provider === 'steam' &&
                    active.canUnsubscribe &&
                    (isSubscribed || (!subscriptions && !canResubscribe))) ||
                    (mod?.isAvailable && (provider === 'local' || provider === 'paradox'))) && (
                    <IconButton
                      icon={provider === 'steam' ? 'link-off' : 'trash'}
                      tooltipSide="top"
                      label={t(provider === 'steam' ? 'mods.unsubscribe' : 'mods.deleteLocal')}
                      disabled={locked}
                      onClick={() => {
                        const steam = provider === 'steam'
                        const canCopy = !!mod?.isAvailable
                        setDetail(null)
                        setKeepLocal(steam && canCopy)
                        setRemoval({
                          id,
                          name,
                          steam,
                          available: canCopy,
                          known,
                          cache: JSON.stringify(active.subscriptions),
                        })
                      }}
                      danger
                    />
                  )}
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )
      return (
        <li
          className="mods-row mods-item"
          key={key}
          data-layout-key={key}
          draggable={draggable}
          onDragStart={(event) => {
            if (!draggable) return
            event.currentTarget.dataset.moving = 'true'
            drag.current = { index, known }
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', reference)
          }}
          onDragEnd={(event) => {
            delete event.currentTarget.dataset.moving
            layout.current?.querySelector('.mods-drop')?.classList.remove('mods-drop')
            drag.current = null
          }}
          onDragOver={(event) => {
            if (draggable && drag.current) {
              event.preventDefault()
              if (index !== drag.current.index) event.currentTarget.classList.add('mods-drop')
            }
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              event.currentTarget.classList.remove('mods-drop')
          }}
          onDrop={(event) => {
            event.preventDefault()
            event.currentTarget.classList.remove('mods-drop')
            if (draggable && drag.current) move(drag.current.index, index, drag.current.known)
            drag.current = null
          }}
        >
          {batch && (
            <Checkbox
              aria-label={name}
              checked={marked}
              disabled={!selectable}
              onChange={toggleSelection}
            />
          )}
          {!cities && tab === 'enabled' && (
            <span className="mods-order" title={sortable ? t('mods.dragOrder') : undefined}>
              {checked && (
                <>
                  {sortable && <Icon name="grip-vertical" size={14} />}
                  {String(index + 1).padStart(2, '0')}
                </>
              )}
            </span>
          )}
          <button
            className="mods-item-heading"
            aria-haspopup={batch ? undefined : 'dialog'}
            aria-pressed={batch ? marked : undefined}
            disabled={batch && !selectable}
            onClick={(event) => (batch ? toggleSelection() : openDetail(event.currentTarget))}
          >
            <ModIcon mod={mod} name={name} />
            <span className="mods-row-label">
              <strong title={row.name}>{name}</strong>
              <span className="mods-row-meta">
                {mod
                  ? t(`mods.source.${mod.source}`)
                  : provider === 'steam'
                    ? t('mods.source.steam')
                    : null}
                {mod?.version && <span>· {mod.version}</span>}
                {!available && !canResubscribe && (
                  <span className={pending ? '' : 'mods-missing'}>
                    {t(pending ? 'mods.waitingInstall' : 'mods.fileMissing')}
                  </span>
                )}
              </span>
            </span>
          </button>
          {!batch && (
            <>
              {workshopId || (provider === 'paradox' && itemId) ? (
                <IconButton
                  icon={workshopId ? 'brand-steam' : 'external-link'}
                  tooltipSide="top"
                  label={t(workshopId ? 'mods.viewWorkshop' : 'mods.openPage')}
                  disabled={locked}
                  onClick={() =>
                    void openModPage(
                      game,
                      workshopId ? 'steam' : 'paradox',
                      workshopId ?? itemId!,
                    ).catch(setApplyError)
                  }
                />
              ) : (
                id &&
                mod?.isAvailable && (
                  <IconButton
                    icon="folder"
                    tooltipSide="top"
                    label={t('mods.openFolder')}
                    disabled={locked}
                    onClick={() => void openModFolder(game, id).catch(setApplyError)}
                  />
                )
              )}
              {drawer}
              <div className="mods-item-actions">{control}</div>
            </>
          )}
        </li>
      )
    })
  return (
    <section ref={panel} className="mods-view mods-manager mods-current">
      <header className="mods-heading">
        <IconButton
          icon="chevron-left"
          tooltipSide="top"
          disabled={busy}
          onClick={() =>
            workshopDetail ? closeWorkshopDetail() : tab !== 'mods' ? onTab('mods') : onBack()
          }
          label={t(workshopDetail ? 'workshop.back' : 'mods.close')}
        />
        <div className="mods-heading-copy">
          <h1 className="page-title">{t(workshopDetail ? 'workshop.tab' : 'mods.title')}</h1>
          {active && browsing && (
            <Menu.Root>
              <Menu.Trigger className="btn btn-ghost mods-pack" disabled={locked}>
                <span ref={packLabelRef}>{packLabel}</span>
                <Icon name="chevron-right" size={14} />
              </Menu.Trigger>
              <Menu.Portal>
                <DropdownContent className="menu mods-menu" sideOffset={5}>
                  {active.packs.map((pack) => (
                    <Menu.Item
                      className="menu-item"
                      key={pack.name}
                      disabled={locked || pack.matches}
                      onSelect={() => apply(pack.name)}
                    >
                      {pack.name}
                      {pack.matches && <Icon name="check" size={14} />}
                    </Menu.Item>
                  ))}
                  {active.packs.length > 0 && <Menu.Separator />}
                  <Menu.Item
                    className="menu-item"
                    disabled={locked || !known.length || invalidSelection}
                    title={invalidSelection ? t('mods.invalidActive') : undefined}
                    onSelect={() => onEdit({ ids: selection })}
                  >
                    {t('mods.saveActive')}
                  </Menu.Item>
                  <Menu.Item
                    className="menu-item danger"
                    title={cities ? t('mods.citiesHint') : undefined}
                    disabled={locked || !active.entries.length}
                    onSelect={() => void apply('')}
                  >
                    {t('mods.disableAll')}
                  </Menu.Item>
                </DropdownContent>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
        <div className={workshopOpen ? 'mods-workshop-link' : 'mods-pack-actions'}>
          {workshopOpen ? (
            <IconButton
              icon="external-link"
              tooltipSide="top"
              label={t('workshop.open')}
              disabled={locked}
              onClick={() =>
                void openModPage(game, 'steam', workshopDetail?.id).catch(setApplyError)
              }
            />
          ) : tab === 'collections' ? (
            <div className="mods-pack-actions" ref={setCollectionActions} />
          ) : packsOpen ? (
            <>
              <IconButton
                icon="file-import"
                tooltipSide="top"
                label={t('mods.importPack')}
                disabled={locked}
                onClick={() =>
                  void perform(async () => {
                    const pack = await importModpack(game)
                    if (pack)
                      onEdit(
                        'token' in pack
                          ? { preview: pack, name: pack.candidate.name }
                          : { name: pack.name },
                      )
                  })
                }
              />
              <IconButton
                label={t('mods.newPack')}
                icon="plus"
                disabled={locked}
                onClick={() => onEdit({})}
              />
            </>
          ) : (
            <>
              {active && (
                <Btn
                  disabled={locked}
                  aria-pressed={batch}
                  onClick={() => {
                    setBatch(!batch)
                    setChosen([])
                  }}
                >
                  {t(batch ? 'workspace.finish' : 'workspace.batch')}
                </Btn>
              )}
              {!batch && (
                <>
                  {' '}
                  <IconButton
                    ref={addTrigger}
                    icon="plus"
                    label={t('mods.addMods')}
                    disabled={locked}
                    onClick={() => setAddOpen(true)}
                  />
                  <Btn variant="primary" disabled={running || locked || !active} onClick={onLaunch}>
                    <Icon name="player-play-filled" size={12} />
                    {t(
                      running
                        ? 'home.running'
                        : launching
                          ? 'home.launching'
                          : 'mods.launchCurrent',
                    )}
                  </Btn>
                </>
              )}
            </>
          )}
        </div>
      </header>
      {!active && error != null && (
        <div role="alert" className="mods-notice mods-error">
          {errorMessage(error)}
        </div>
      )}
      {!active && !error && (
        <div className="mods-startup">
          <LoadingBar label={t('common.loading')} width={320} />
        </div>
      )}
      {active && (
        <>
          {!workshopDetail && (
            <div className="mods-toolbar">
              <div className="mods-tabs">
                <Segmented<Tab>
                  variant="tabs"
                  label={t('mods.title')}
                  value={tab}
                  disabled={locked}
                  onChange={onTab}
                  options={[
                    {
                      value: 'mods',
                      label: t('mods.modsTab'),
                      icon: 'blocks',
                      count: allRows.length,
                    },
                    {
                      value: 'enabled',
                      label: t('mods.activeGroup'),
                      icon: 'checklist',
                      count: known.length,
                    },
                    {
                      value: 'packs',
                      label: t('mods.packs'),
                      icon: 'package',
                      count: active.packs.length,
                    },
                    { value: 'collections', label: t('collections.title'), icon: 'package' },
                    { value: 'workshop', label: t('workshop.tab'), icon: 'brand-steam' },
                  ]}
                />
              </div>
              {workshopOpen && <div className="workshop-slot" ref={setToolbar} />}
              {browsing && (
                <div className="mods-utilities">
                  <SearchInput
                    label={t('mods.search')}
                    value={query}
                    className="mods-search"
                    onChange={setQuery}
                  />
                  <Select
                    filterIcon="adjustments-horizontal"
                    label={t('mods.allSources')}
                    value={source}
                    onChange={setSource}
                    options={[
                      { value: '', label: t('mods.allSources') },
                      ...(['match', 'mismatch', 'unknown'] as const).map((value) => ({
                        value,
                        label: t(`mods.compatibility.${value}`),
                      })),
                      ...(['steam', 'local', 'paradox'] as const)
                        .filter((key) => key !== 'paradox' || !cities)
                        .map((value) => ({ value, label: t(`mods.source.${value}`) })),
                    ]}
                  />
                  <IconButton
                    icon="brand-steam"
                    tooltipSide="top"
                    label={t('mods.syncSteam')}
                    disabled={locked}
                    tooltip={`${t('mods.syncSteam')} · ${
                      subscriptions
                        ? t(synced ? 'mods.synced' : 'mods.cachedCount', {
                            count: subscriptions.length,
                          })
                        : t('mods.noSubscriptions')
                    }`}
                    onClick={() =>
                      void perform(async () =>
                        setSynced({
                          cache: JSON.stringify(active.subscriptions),
                          ids: await steamSubscriptions(game),
                        }),
                      )
                    }
                  />
                  <IconButton
                    icon="refresh"
                    tooltipSide="top"
                    label={t('mods.refresh')}
                    busy={manualRefresh}
                    disabled={locked || manualRefresh}
                    onClick={() => {
                      setApplyError(null)
                      setManualRefresh(true)
                      setGeneration((n) => n + 1)
                    }}
                  />
                </div>
              )}
            </div>
          )}
          {!workshopDetail && active.warnings.length > 0 && (
            <details className="mods-notice">
              <summary>{t('mods.scanWarnings', { count: active.warnings.length })}</summary>
              {active.warnings.map((warning, i) => (
                <p key={i}>{warning}</p>
              ))}
            </details>
          )}
          <SteamWorkshop
            key={game}
            selected={workshopDetail}
            onSelect={setWorkshopDetail}
            toolbar={toolbar}
            queue={queue}
            game={game}
            visible={workshopOpen}
            supported={!!active.canSubscribe}
            installed={installed}
            subscriptions={subscriptions ?? null}
            locked={locked}
            errorMessage={errorMessage}
            onSubscribed={(ids) => {
              setSynced({ cache: JSON.stringify(active.subscriptions), ids })
              setGeneration((n) => n + 1)
            }}
          />
          {!workshopOpen && (
            <div className="mods-catalog" ref={page}>
              {tab === 'collections' ? (
                <Collections
                  actions={collectionActions}
                  exportPack={exportPack}
                  key={game}
                  game={game}
                  locked={locked}
                  perform={perform}
                  apply={apply}
                  edit={(name) => onEdit({ name })}
                  installed={new Set(installed.keys())}
                  available={
                    new Map(
                      active.mods
                        .filter((mod) => mod.isAvailable && mod.source !== 'builtin')
                        .map((mod) => [mod.id, modDisplayName(mod.id, mod.name, locale)]),
                    )
                  }
                />
              ) : packsOpen ? (
                <div className="mods-cards" ref={packLayout}>
                  {!active.packs.length && <PackEmpty message={t('mods.emptyPacks')} />}
                  {active.packs.map((pack) => (
                    <article
                      className="mods-pack-card"
                      key={pack.name}
                      data-layout-key={pack.name}
                      data-current={pack.matches || undefined}
                      aria-label={pack.name}
                    >
                      <button
                        className="mods-cover"
                        disabled={locked}
                        aria-label={t('mods.editPack') + ' · ' + pack.name}
                        onClick={() => onEdit({ name: pack.name })}
                      >
                        {pack.coverIds?.some((id) => installed.get(id)?.iconPath) ? (
                          pack.coverIds.map((id, i) => {
                            const mod = installed.get(id)
                            return (
                              <ModIcon
                                key={i}
                                mod={mod}
                                name={modDisplayName(id, mod?.name ?? id, locale)}
                              />
                            )
                          })
                        ) : (
                          <Icon name="package" size={42} />
                        )}
                      </button>
                      <div className="mods-card-actions">
                        <div className="mods-card-info">
                          <h2 title={pack.name}>{pack.name}</h2>
                          <div className="mods-row-meta">
                            {t('mods.packSize', { count: pack.count })}
                            {pack.locked && <span>{t('mods.locked')}</span>}
                          </div>
                        </div>
                        <IconButton
                          icon="pencil"
                          tooltipSide="top"
                          label={t('mods.editPack') + ' · ' + pack.name}
                          disabled={locked}
                          onClick={() => onEdit({ name: pack.name })}
                        />
                        <IconButton
                          icon="file-export"
                          label={t('workspace.export') + ' · ' + pack.name}
                          disabled={locked}
                          onClick={() => {
                            setExportPack(pack.name)
                            onTab('collections')
                          }}
                        />
                        {pack.matches ? (
                          <span className="mods-pack-current">
                            <Icon name="check" size={15} />
                            {t('mods.currentPack')}
                          </span>
                        ) : (
                          <Btn
                            size="sm"
                            variant="primary"
                            disabled={locked}
                            onClick={() => apply(pack.name)}
                          >
                            {t('mods.applyPack')}
                          </Btn>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="mods-browse-list" ref={layout}>
                  {!rows.length && (
                    <div ref={revealEmpty} className="mods-empty mods-empty-center">
                      <Icon
                        name={tab === 'enabled' ? 'blocks' : 'package'}
                        size={52}
                        className="mods-empty-icon"
                      />
                      <p>
                        {t(
                          query || source
                            ? 'mods.noMatches'
                            : tab === 'enabled'
                              ? 'mods.noneEnabled'
                              : 'mods.noInstalled',
                        )}
                      </p>
                    </div>
                  )}
                  {rows.length > 0 && tab === 'enabled' && !batch && canSort && (
                    <p className="mods-sort-hint">{t('mods.dragOrder')}</p>
                  )}
                  <ol className="mods-list">{items}</ol>
                </div>
              )}
            </div>
          )}
          {!batchHidden && browsing && (
            <FloatingActionBar
              ref={batchRef}
              inert={!batch}
              summary={
                <>
                  <strong role="status">
                    {progress ?? t('workspace.selected', { count: targets.length })}
                  </strong>
                  <Btn
                    size="sm"
                    variant="ghost"
                    disabled={batchLocked || !eligible.length}
                    onClick={() => setChosen(targets.length === eligible.length ? [] : eligible)}
                  >
                    {t(targets.length === eligible.length ? 'workspace.clear' : 'workspace.all')}
                  </Btn>
                </>
              }
            >
              {(
                [
                  ['enable', toEnable],
                  ['disable', toDisable],
                ] as const
              ).map(([action, ids]) => (
                <Btn
                  key={action}
                  variant={action === 'enable' ? 'primary' : 'default'}

                  disabled={batchLocked || !ids.length}
                  onClick={() => void perform(() => runBatch(ids, action))}
                >
                  {t('workspace.' + action)} · {ids.length}
                </Btn>
              ))}
              <Menu.Root>
                <Menu.Trigger className="btn" disabled={batchLocked || !targets.length}>
                  <Icon name="plus" />
                  {t('mods.addToExisting')}
                </Menu.Trigger>
                <Menu.Portal>
                  <DropdownContent className="menu mods-menu" sideOffset={5}>
                    {active.packs.map((pack) => (
                      <Menu.Item
                        key={pack.name}
                        className="menu-item"
                        disabled={pack.locked}
                        onSelect={() => onEdit({ name: pack.name, appendIds: targets })}
                      >
                        {pack.name}
                      </Menu.Item>
                    ))}
                    <Menu.Item className="menu-item" onSelect={() => onEdit({ ids: targets })}>
                      {t('mods.newPack')}
                    </Menu.Item>
                  </DropdownContent>
                </Menu.Portal>
              </Menu.Root>
              <Btn
                variant="danger-outline"
                disabled={batchLocked || !toDelete.length}
                onClick={() => askRemoval(toDelete, false)}
              >
                <Icon name="trash" />
                {t('mods.deleteLocal')} · {toDelete.length}
              </Btn>
              {active.canUnsubscribe && (
                <Btn
                  variant="danger-outline"
                  disabled={batchLocked || !toUnsubscribe.length}
                  onClick={() => askRemoval(toUnsubscribe, true)}
                >
                  <Icon name="link-off" />
                  {t('mods.unsubscribe')} · {toUnsubscribe.length}
                </Btn>
              )}
            </FloatingActionBar>
          )}
        </>
      )}
      <ModalDialog
        compact
        open={!!removal}
        tone={keepLocal ? 'default' : 'danger'}
        icon="link-off"
        actionMarkRef={removal?.steam ? unlinkMark : undefined}
        deleteMarkRef={removal?.steam ? undefined : deleteMark}
        width={500}
        title={t(removal?.steam ? 'mods.unsubscribeTitle' : 'mods.deleteLocal')}
        onClose={() => {
          if (!applying.current) setRemoval(null)
        }}
        footer={
          <>
            <Btn data-dialog-cancel disabled={busy} onClick={() => setRemoval(null)}>
              {t('common.cancel')}
            </Btn>
            <Btn
              disabled={busy || launching || (!!removal?.targets && running)}
              variant={keepLocal ? 'primary' : 'danger'}
              onClick={confirmRemoval}
            >
              {t(
                busy
                  ? keepLocal
                    ? 'mods.copyingMod'
                    : 'mods.workingFiles'
                  : removal?.steam
                    ? 'mods.unsubscribe'
                    : 'mods.deleteLocal',
              )}
            </Btn>
          </>
        }
      >
        {removal && (
          <div className="mods-removal">
            {applyError != null && <p role="alert">{errorMessage(applyError)}</p>}
            <strong role="status">{progress ?? removal.name}</strong>
            {removal.targets && (
              <ul className="mods-batch-targets">
                {removal.targets.map((id) => (
                  <li key={id}>
                    {installed.get(id)?.name} · {id}
                  </li>
                ))}
              </ul>
            )}
            {removal.steam ? (
              <>
                <p>{t('mods.unsubscribePrompt')}</p>
                {[false, true].map((keep) => (
                  <label key={String(keep)} className="mods-removal-option">
                    <input
                      type="radio"
                      name="workshop-files"
                      checked={keepLocal === keep}
                      disabled={busy || (keep && !removal.available)}
                      onChange={() => setKeepLocal(keep)}
                    />
                    <span>
                      <strong>{t(keep ? 'mods.keepVersion' : 'mods.removeWorkshop')}</strong>
                      <span>
                        {t(
                          !keep
                            ? 'mods.removeWorkshopHint'
                            : removal.available
                              ? 'mods.keepVersionHint'
                              : 'mods.keepUnavailable',
                        )}
                      </span>
                    </span>
                  </label>
                ))}
                <p className="mods-removal-note">
                  {t(keepLocal ? 'mods.keepVersionNote' : 'mods.removeWorkshopNote')}
                </p>
              </>
            ) : (
              <p>{t('mods.deleteLocalNote')}</p>
            )}
          </div>
        )}
      </ModalDialog>
      {active && (
        <AddModsDialog
          game={game}
          cities={cities}
          canSubscribe={!!active.canSubscribe}
          locked={locked}
          open={addOpen}
          onClose={() => setAddOpen(false)}
          errorMessage={errorMessage}
          onImported={() => setGeneration((n) => n + 1)}
          onSubscribed={(ids) => {
            setSynced({ cache: JSON.stringify(active.subscriptions), ids })
            setGeneration((n) => n + 1)
          }}
          subscribedIds={subscriptions ? new Set(subscriptions) : undefined}
          onBrowseWorkshop={() => onTab('workshop')}
          returnFocusRef={addTrigger}
        />
      )}
      {active?.canSubscribe && (
        <InstallList
          queue={queue}
          game={game}
          errorMessage={errorMessage}
          locked={locked}
          installed={installed}
          onSubscribed={(ids) => {
            setSynced({ cache: JSON.stringify(active.subscriptions), ids })
            setGeneration((n) => n + 1)
          }}
        />
      )}
    </section>
  )
}
