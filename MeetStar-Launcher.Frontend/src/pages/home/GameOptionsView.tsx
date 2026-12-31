import { useEffect, useImperativeHandle, useState } from 'react'
import { gameOptions, type GameOptions } from '../../api/gameOptions'
import { IpcError } from '../../api/ipc'
import { errorCodeToKey } from '../../i18n/errorKeys'
import { modDisplayName, modSearchText } from '../../i18n/modNames'
import { useLocale } from '../../i18n/react'
import ModIcon from '../../components/ModIcon'
import Btn from '../../components/ui/Btn'
import IconButton from '../../components/ui/IconButton'
import Input from '../../components/ui/Input'
import Select from '../../components/ui/Select'
import Switch from '../../components/ui/Switch'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { notify } from '../../components/ui/toast'
import './GamePreferencesView.css'
import type { PreferencesHandle } from './GamePreferencesView'

interface Props {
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

/** 展示宿主扫描的选项。写入失败保持未应用的选择，重新读取前确认放弃。 */
export default function GameOptionsView({
  name,
  ref,
  onBack,
  shared = true,
  cities,
  running,
}: Props) {
  const { locale, t } = useLocale()
  const [data, setData] = useState<GameOptions>()
  const [changed, setChanged] = useState(new Set<string>())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [reload, setReload] = useState(0)
  const dirty = changed.size > 0
  const locked = !!running || saving || !shared
  const confirmLeave = () => !saving && (!dirty || window.confirm(t('gameOptions.discard')))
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
    setData(undefined)
    setError('')
    setChanged(new Set())
    setReload((v) => v + 1)
  }
  function checked(item: GameOptions['items'][number]) {
    return changed.has(item.id) ? !item.enabled : item.enabled
  }
  async function apply() {
    if (!data || locked || !dirty) return
    setSaving(true)
    try {
      const updated = await gameOptions(name, {
        revision: data.revision,
        enabled: data.items.filter(checked).map((item) => item.id),
      })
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
  const visible = data?.items.filter(
    (item) =>
      modSearchText(item.id, item.name).includes(term) &&
      (status === 'all' || checked(item) === (status === 'enabled')),
  )
  const title = t(cities ? 'gameOptions.cities' : 'gameOptions.dlc')
  return (
    <section className="game-preferences">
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
      </header>
      <div className="preferences-panel options-panel">
        <div className="preference-actions">
          <p>{t(cities ? 'gameOptions.citiesHint' : 'gameOptions.dlcHint')}</p>
          <IconButton
            icon="refresh"
            label={t('gamePreferences.reload')}
            disabled={saving || (!data && !error)}
            onClick={refresh}
          />
          <Btn variant="primary" disabled={locked || !dirty} onClick={() => void apply()}>
            {saving ? t('gamePreferences.saving') : t('gameOptions.apply')}
            {dirty ? ' (' + changed.size + ')' : ''}
          </Btn>
        </div>
        {running && <p>{t('gameOptions.running')}</p>}
        {!shared && <p>{t('error.gameConfigUnverified')}</p>}
        {error && <p role="alert">{t(error)}</p>}
        {!data && !error && <SkeletonGroup shapes={5} aria-busy="true" />}
        {data && (
          <>
            <div className="preference-actions">
              <Input
                type="search"
                aria-label={t('gameOptions.search')}
                placeholder={t('gameOptions.search')}
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
              />
              <Select
                label={title}
                value={status}
                onChange={setStatus}
                options={['all', 'enabled', 'disabled'].map((value) => ({
                  value,
                  label: t('gameOptions.' + value),
                }))}
              />
            </div>
            {!visible?.length && (
              <p>{t(data.items.length ? 'gameOptions.noResults' : 'gameOptions.empty')}</p>
            )}
            {visible?.map((item) => {
              const label = modDisplayName(item.id, item.name, locale)
              return (
                <div className="preference-row" key={item.id}>
                  {!cities && <ModIcon wide mod={item} name={label} />}
                  <span className="option-label">{label}</span>
                  {item.enabled === null ? (
                    <p>{t('gameOptions.' + item.source)}</p>
                  ) : (
                    <Switch
                      label={label}
                      checked={!!checked(item)}
                      disabled={locked}
                      onCheckedChange={() =>
                        setChanged((prev) => {
                          const next = new Set(prev)
                          if (!next.delete(item.id)) next.add(item.id)
                          return next
                        })
                      }
                    />
                  )}
                </div>
              )
            })}
          </>
        )}
      </div>
    </section>
  )
}
