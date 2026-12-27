import { useEffect, useRef, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import Switch from '../../components/ui/Switch'
import {
  readActiveMods,
  applyMods,
  steamSubscriptions,
  toggleActiveMod,
  openModPage,
  type ActiveMods,
} from '../../api/mods'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import { useLocale } from '../../i18n/react'
import ModsView, { type ModsViewProps } from './ModsView'

type Props = ModsViewProps & { onLaunchCurrent: () => void }

/** 首页只显示游戏实际配置。退出编辑器时重新读取，避免草稿替换当前状态。 */
export default function ActiveModsView({ onLaunchCurrent, ...props }: Props) {
  const [editing, setEditing] = useState(false)
  if (editing) return <ModsView {...props} onBack={() => setEditing(false)} />
  return (
    <CurrentMods
      cities={props.cities}
      game={props.game}
      launching={props.launching}
      onBack={props.onBack}
      onEdit={() => setEditing(true)}
      onLaunch={onLaunchCurrent}
      errorMessage={props.errorMessage}
    />
  )
}

function CurrentMods({
  cities,
  game,
  launching,
  onBack,
  onEdit,
  onLaunch,
  errorMessage,
}: Pick<ModsViewProps, 'cities' | 'game' | 'launching' | 'onBack' | 'errorMessage'> & {
  onEdit: () => void
  onLaunch: () => void
}) {
  const { t } = useLocale()
  const [query, setQuery] = useState('')
  const [synced, setSynced] = useState<{ cache: string; ids: string[] } | null>(null)
  const [active, setActive] = useState<ActiveMods | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [applyError, setApplyError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [generation, setGeneration] = useState(0)
  const applying = useRef(false)
  useEffect(() => {
    if (busy) return
    let disposed = false
    let pending = false
    let known: string | undefined
    let polls = 0
    async function read(force = false) {
      if (pending || document.hidden || applying.current) return
      pending = true
      try {
        // Steam 写入安装目录时，订阅 ID 和官启配置可能保持不变。
        const refreshCatalog = force || ++polls >= 3
        const result = await readActiveMods(game, refreshCatalog ? undefined : known)
        if (disposed || applying.current) return
        if (result) {
          polls = 0
          known = result.revision
          setSynced((previous) =>
            previous?.cache === JSON.stringify(result.subscriptions) ? previous : null,
          )
          setActive(result)
        }
        setError(null)
      } catch (reason) {
        if (!disposed && !applying.current) {
          known = undefined
          setActive(null)
          setError(reason)
        }
      } finally {
        pending = false
      }
    }
    const reload = () => void read(true)
    reload()
    const timer = window.setInterval(() => void read(), 1500)
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    return () => {
      disposed = true
      window.clearInterval(timer)
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [game, busy, generation])
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('.mods-menu[data-state="open"]')
      )
        return
      event.preventDefault()
      if (!applying.current) onBack()
    }
    document.body.addEventListener('keydown', escape)
    return () => document.body.removeEventListener('keydown', escape)
  }, [onBack])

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

  function apply(name: string) {
    if (name || window.confirm(t('mods.confirmDisable'))) void perform(() => applyMods(game, name))
  }

  const subscriptions = synced?.ids ?? active?.subscriptions
  const subscribed = new Set(subscriptions?.map((id) => 'steam:' + id))
  const installed = new Map(active?.mods.map((mod) => [mod.id, mod]))
  const enabled = new Set(active?.entries.map((entry) => entry.id))
  const rows = active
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
                subscribed.has(mod.id) ||
                !subscriptions),
          )
          .map((mod) => ({
            id: mod.id,
            reference: mod.id,
            name: mod.name,
            available: mod.isAvailable,
            index: -1,
          })),
        ...Array.from(cities ? [] : subscribed)
          .filter((id) => !installed.has(id) && !enabled.has(id))
          .map((id) => ({ id, reference: id, name: id, available: false, index: -1 })),
      ].filter((row) =>
        [row.name, row.id, row.reference].some((text) =>
          text?.toLowerCase().includes(query.trim().toLowerCase()),
        ),
      )
    : []
  const locked = busy || launching
  const match = active?.packs.find((pack) => pack.matches)
  return (
    <section className="mods-view mods-manager mods-current">
      <header className="mods-heading">
        <Btn variant="ghost" disabled={busy} onClick={onBack} aria-label={t('mods.close')}>
          <Icon name="chevron-right" className="mods-back-icon" size={17} />
        </Btn>
        <div className="mods-heading-copy">
          <h1 className="page-title">{t('mods.title')}</h1>
          <span className="mods-subtitle">{game}</span>
        </div>
        <div className="mods-pack-actions">
          <Btn className="mods-manage" disabled={locked} onClick={onEdit}>
            {t('mods.editPacks')}
          </Btn>
          <Menu.Root>
            <Menu.Trigger className="btn mods-pack" disabled={locked || !active?.packs.length}>
              {t('mods.switchPack')}
              <Icon name="chevron-right" size={14} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content
                className="menu mods-menu"
                sideOffset={5}
                align="end"
                collisionPadding={12}
              >
                {active?.packs.map((pack) => (
                  <Menu.Item
                    key={pack.name}
                    className="menu-item"
                    onSelect={() => void apply(pack.name)}
                  >
                    <span>{pack.name}</span>
                    <span className="mods-subtitle">
                      {t('mods.packSize', { count: pack.count })} {pack.locked && t('mods.locked')}
                    </span>
                    {pack.matches && <Icon name="check" size={15} />}
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          <Btn variant="primary" disabled={locked || !active} onClick={onLaunch}>
            <Icon name="player-play-filled" size={12} />
            {t(launching ? 'home.launching' : 'mods.launchCurrent')}
          </Btn>
        </div>
      </header>
      {(error || applyError) != null && (
        <div role="alert" className="mods-notice mods-error">
          {errorMessage(error ?? applyError)}
        </div>
      )}
      {!active && !error && <progress />}
      {active && (
        <>
          <div className="mods-toolbar">
            <div className="mods-heading-copy">
              <strong>{t('mods.enabledNow', { count: active.entries.length })}</strong>
              {!!active.entries.length && (
                <span className="mods-subtitle">
                  {match ? t('mods.matchedPack', { name: match.name }) : t('mods.customActive')}
                </span>
              )}
            </div>
            <input
              type="search"
              className="mods-search"
              aria-label={t('mods.search')}
              placeholder={t('mods.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Btn
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() =>
                void perform(async () =>
                  setSynced({
                    cache: JSON.stringify(active.subscriptions),
                    ids: await steamSubscriptions(game),
                  }),
                )
              }
            >
              <Icon name="brand-steam" size={15} />
              {t('mods.syncSteam')}
            </Btn>
            <Btn
              size="sm"
              variant="ghost"
              disabled={locked || !active.entries.length}
              onClick={() => void apply('')}
            >
              {t('mods.disableAll')}
            </Btn>
            <Btn
              size="sm"
              variant="ghost"
              aria-label={t('mods.refresh')}
              disabled={locked}
              onClick={() => {
                setApplyError(null)
                setGeneration((n) => n + 1)
              }}
            >
              <Icon name="refresh" size={15} />
            </Btn>
          </div>
          <div className="mods-current-summary mods-subtitle">
            <span>
              {t('mods.installedCount', {
                count: active.mods.filter((mod) => mod.isAvailable).length,
              })}
            </span>
            <span>
              {subscriptions
                ? t(synced ? 'mods.synced' : 'mods.cachedCount', { count: subscriptions.length })
                : t('mods.noSubscriptions')}
            </span>
            {!active.entries.length && (
              <span>{t(active.configured ? 'mods.noneActive' : 'mods.noConfig')}</span>
            )}
          </div>
          {active.warnings.length > 0 && (
            <details className="mods-notice">
              <summary>{t('mods.scanWarnings', { count: active.warnings.length })}</summary>
              {active.warnings.map((warning, i) => (
                <p key={i}>{warning}</p>
              ))}
            </details>
          )}
          <div className="mods-catalog">
            {!rows.length && (
              <p className="mods-empty">{t(query ? 'mods.noMatches' : 'mods.noInstalled')}</p>
            )}
            <ol className="mods-list">
              {rows.map((row) => {
                const { id, index, available, name, reference } = row
                const checked = index >= 0
                const mod = id ? installed.get(id) : undefined
                const isSubscribed = id && subscribed.has(id)
                const pending = isSubscribed && !available
                return (
                  <li
                    className="mods-row mods-item"
                    data-enabled={checked || undefined}
                    key={checked ? 'active:' + index + reference : id}
                  >
                    <span className="mods-order">{checked ? index + 1 : ''}</span>
                    <span className="mods-icon">
                      {Array.from(name.trim())[0] || <Icon name="puzzle" size={18} />}
                    </span>
                    <div className="mods-row-label">
                      <strong>{name}</strong>
                      <span className="mods-row-meta">
                        {name !== reference && <span>{reference}</span>}
                        {mod?.version && <span>{mod.version}</span>}
                        {!available && (
                          <span className="mods-missing">
                            {t(pending ? 'mods.waitingInstall' : 'mods.fileMissing')}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="mods-item-actions">
                      {pending && id ? (
                        <Btn
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void openModPage(game, 'steam', id.slice(6)).catch(setApplyError)
                          }
                        >
                          {t('mods.viewWorkshop')}
                        </Btn>
                      ) : (
                        <span className="mods-subtitle mods-provider">
                          {isSubscribed
                            ? t('mods.subscribed')
                            : mod
                              ? t(`mods.source.${mod.source}`)
                              : null}
                        </span>
                      )}
                      <Switch
                        label={t('mods.enableInGame', { name })}
                        checked={checked}
                        disabled={locked || (!checked && (!available || !id))}
                        onCheckedChange={() =>
                          void perform(() =>
                            toggleActiveMod(
                              game,
                              active.entries.map((item) => item.reference),
                              checked ? { disableIndex: index } : { enableId: id! },
                            ),
                          )
                        }
                      />
                    </div>
                  </li>
                )
              })}
            </ol>
          </div>
          <p className="mods-subtitle">{t(cities ? 'mods.citiesHint' : 'mods.switchHint')}</p>
        </>
      )}
    </section>
  )
}
