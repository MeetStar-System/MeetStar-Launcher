import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { revealEmpty, useLayoutMotion } from '../../motion'
import { gameOptions, type GameOptions } from '../../api/gameOptions'
import { IpcError } from '../../api/ipc'
import { errorCodeToKey } from '../../i18n/errorKeys'
import { modDisplayName, modSearchText } from '../../i18n/modNames'
import { useLocale } from '../../i18n/react'
import ModIcon from '../../components/ModIcon'
import Btn from '../../components/ui/Btn'
import SuccessMark from '../../components/ui/SuccessMark'
import ActionLabel from '../../components/ui/ActionLabel'
import IconButton from '../../components/ui/IconButton'
import SearchInput from '../../components/ui/SearchInput'
import Select from '../../components/ui/Select'
import Switch from '../../components/ui/Switch'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { notify } from '../../components/ui/toast'
import './GamePreferencesView.css'
import './GameOptionsView.css'
import type { PreferencesHandle } from './GamePreferencesView'

type OptionItem = GameOptions['items'][number]
const categories = [
  'expansion',
  'content',
  'unit_pack',
  'music_pack',
  'story_pack',
  'species_pack',
  'immersion_pack',
  'cosmetic',
  'flavor_pack',
  'soundtrack',
]

function categoryOf(item: OptionItem): string {
  const original = item.category?.trim() ?? ''
  const value = original.toLowerCase()
  if (value === 'music') return 'music_pack'
  return categories.includes(value) ? value : original
}

interface Props {
  memorySettings?: React.ReactNode
  name: string
  ref?: React.Ref<PreferencesHandle>
  onBack: () => void
  shared?: boolean
  cities?: boolean
  running?: boolean
}

function failure(reason: unknown): string {
  return (reason instanceof IpcError && errorCodeToKey(reason.code)) || 'error.actionFailed'
}

/** DLC 切换时立即写入，都市天际线内置选项保留手动应用。 */
export default function GameOptionsView({
  name,
  ref,
  onBack,
  shared = true,
  cities,
  memorySettings,
  running,
}: Props) {
  const { locale, t } = useLocale()
  const [data, setData] = useState<GameOptions>()
  const panel = useLayoutMotion(!!data && !cities, '.dlc-card[data-layout-key]', 12, true)
  const [changed, setChanged] = useState(new Set<string>())
  const [applied, setApplied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [status, setStatus] = useState('all')
  const [reload, setReload] = useState(0)
  const desired = useRef(new Map<string, boolean>())
  const [pending, setPending] = useState(new Map<string, boolean>())
  const dirty = changed.size > 0
  const locked = !!running || (!!cities && saving) || !shared
  const confirmLeave = () =>
    !desired.current.size && !saving && (!dirty || window.confirm(t('gameOptions.discard')))
  useImperativeHandle(ref, () => ({ confirmLeave }))
  useEffect(() => {
    let current = true
    void gameOptions(name).then(
      (result) => {
        if (current) setData(result)
      },
      (reason) => {
        if (current) setError(failure(reason))
      },
    )
    return () => {
      current = false
    }
  }, [name, reload])

  function refresh() {
    if (!confirmLeave()) return
    setCategory(null)
    setApplied(false)
    setData(undefined)
    setError('')
    setChanged(new Set())
    setReload((v) => v + 1)
  }
  function checked(item: GameOptions['items'][number]) {
    if (!cities) return pending.get(item.id) ?? item.enabled
    return changed.has(item.id) ? !item.enabled : item.enabled
  }
  // 宿主按整份列表校验修订。串行提交，写入期间同一项只保留最后一次选择。
  async function toggleDlc(id: string, value: boolean) {
    if (!data || locked) return
    const changes = desired.current
    const writing = changes.size > 0
    changes.set(id, value)
    setPending(new Map(changes))
    if (writing) return
    setSaving(true)
    setError('')
    let confirmed = data
    try {
      while (changes.size) {
        const sent = new Map(changes)
        confirmed = await gameOptions(name, {
          revision: confirmed.revision,
          enabled: confirmed.items
            .filter((item) => item.enabled !== null && (sent.get(item.id) ?? item.enabled))
            .map((item) => item.id),
        })
        setData(confirmed)
        for (const [key, target] of changes) {
          if (sent.get(key) === target) changes.delete(key)
        }
        // 排队期间切回原值的开关无需再次写盘。
        for (const item of confirmed.items) {
          if (changes.get(item.id) === item.enabled) changes.delete(item.id)
        }
        setPending(new Map(changes))
      }
    } catch (reason) {
      changes.clear()
      setPending(new Map())
      setError(failure(reason))
    } finally {
      setSaving(false)
    }
  }
  async function apply() {
    if (!data || locked || !dirty) return
    setSaving(true)
    try {
      const updated = await gameOptions(name, {
        revision: data.revision,
        enabled: data.items.filter(checked).map((item) => item.id),
      })
      setApplied(true)
      setData(updated)
      setChanged(new Set())
      setError('')
      notify(t('gameOptions.updated'))
    } catch (reason) {
      setError(failure(reason))
    } finally {
      setSaving(false)
    }
  }
  const term = query.trim().toLowerCase()
  function categoryLabel(value: string): string {
    if (!value) return t('gameOptions.other')
    return categories.includes(value) ? t('gameOptions.categories.' + value) : value
  }
  const groups = new Map<string, OptionItem[]>()
  for (const item of data?.items ?? []) {
    const key = cities ? '' : categoryOf(item)
    const group = groups.get(key) ?? []
    group.push(item)
    groups.set(key, group)
  }
  const keys = [...groups.keys()].sort((a, b) => {
    const rank = (key: string) =>
      key === ''
        ? categories.length + 1
        : categories.includes(key)
          ? categories.indexOf(key)
          : categories.length
    return rank(a) - rank(b) || a.localeCompare(b, locale)
  })
  const visible = keys
    .filter((key) => category === null || category === key)
    .map((key) => ({
      key,
      items: groups.get(key)!.filter((item) => {
        const enabled = checked(item)
        const matches =
          status === 'all' ||
          (status === 'readonly' ? enabled === null : enabled === (status === 'enabled'))
        return matches && modSearchText(item.id, item.name).includes(term)
      }),
    }))
    .filter((group) => group.items.length)
  const title = t(cities ? 'gameOptions.cities' : 'gameOptions.dlc')
  const actions = (
    <div className="preference-controls">
      <IconButton
        icon="refresh"
        label={t('gamePreferences.reload')}
        disabled={saving || (!data && !error)}
        onClick={refresh}
      />
      {cities && (
        <Btn
          variant="primary"
          aria-busy={saving}
          disabled={locked || !dirty}
          onClick={() => void apply()}
        >
          <ActionLabel state={saving ? 'saving' : applied ? 'applied' : 'apply'} busy={saving}>
            {applied && !saving && <SuccessMark />}
            {saving ? t('gamePreferences.saving') : t('gameOptions.apply')}
            {dirty ? ' (' + changed.size + ')' : ''}
          </ActionLabel>
        </Btn>
      )}
    </div>
  )
  return (
    <section className={cities ? 'game-preferences' : 'game-preferences dlc-page'}>
      <header className="preferences-heading">
        <IconButton
          icon="chevron-left"
          label={t('gamePreferences.back')}
          disabled={saving}
          onClick={() => {
            if (confirmLeave()) onBack()
          }}
        />
        <h1 className="page-title">{title}</h1>
        <span className="preferences-game">{name}</span>
        {!cities && actions}
      </header>
      <div
        ref={panel}
        className={cities ? 'preferences-panel options-panel' : 'options-panel dlc-panel'}
      >
        {memorySettings}
        {cities && (
          <div className="preference-actions">
            <p>{t('gameOptions.citiesHint')}</p>
            {actions}
          </div>
        )}
        {running && <p>{t('gameOptions.running')}</p>}
        {!shared && <p>{t('error.gameConfigUnverified')}</p>}
        {error && <p role="alert">{t(error)}</p>}
        {!data && !error && <SkeletonGroup handoff shapes={5} aria-busy="true" />}
        {data && (
          <>
            <div className={cities ? 'preference-actions' : 'dlc-tools'}>
              <SearchInput label={t('gameOptions.search')} value={query} onChange={setQuery} />

              {!cities && (
                <Select
                  label={t('gameOptions.category')}
                  value={category === null ? 'all' : 'type:' + category}
                  onChange={(value) => setCategory(value === 'all' ? null : value.slice(5))}
                  options={[
                    { value: 'all', label: t('gameOptions.allCategories') },
                    ...keys.map((key) => ({ value: 'type:' + key, label: categoryLabel(key) })),
                  ]}
                />
              )}
              <Select
                label={t('gameOptions.status')}
                value={status}
                onChange={setStatus}
                options={['all', 'enabled', 'disabled', ...(cities ? [] : ['readonly'])].map(
                  (value) => ({ value, label: t('gameOptions.' + value) }),
                )}
              />
            </div>
            {!visible.length && (
              <p ref={revealEmpty} className={cities ? undefined : 'dlc-empty'}>
                {t(data.items.length ? 'gameOptions.noResults' : 'gameOptions.empty')}
              </p>
            )}
            {visible.map(({ key, items }) => (
              <div key={key} className={cities ? undefined : 'dlc-group'}>
                {!cities && (
                  <h2>
                    {categoryLabel(key)} <span>{items.length}</span>
                  </h2>
                )}
                <div className={cities ? undefined : 'dlc-grid'}>
                  {items.map((item) => {
                    const label = modDisplayName(item.id, item.name, locale)
                    const state = checked(item)
                    return (
                      <div
                        key={item.id}
                        className={cities ? 'preference-row' : 'dlc-card'}
                        data-layout-key={cities ? undefined : item.id}
                        data-pending={pending.has(item.id) || changed.has(item.id) || undefined}
                      >
                        {!cities && <ModIcon wide mod={item} name={label} />}
                        <span className="option-label">
                          {label}
                          {!cities && (
                            <small>
                              {t(
                                'gameOptions.' +
                                  (state === null ? item.source : state ? 'enabled' : 'disabled'),
                              )}
                              {pending.has(item.id) && ' · ' + t('gamePreferences.saving')}
                            </small>
                          )}
                        </span>
                        {state !== null && (
                          <Switch
                            label={label}
                            checked={state}
                            disabled={locked}
                            onCheckedChange={(value) => {
                              if (!cities) {
                                void toggleDlc(item.id, value)
                                return
                              }
                              setApplied(false)
                              setChanged((prev) => {
                                const next = new Set(prev)
                                if (!next.delete(item.id)) next.add(item.id)
                                return next
                              })
                            }}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  )
}
