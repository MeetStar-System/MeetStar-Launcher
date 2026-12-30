import { useEffect, useImperativeHandle, useState } from 'react'
import { gamePreferences, type GamePreferences } from '../api/gamePreferences'
import { errorCodeToKey } from '../i18n/errorKeys'
import { IpcError } from '../api/ipc'
import { useLocale } from '../i18n/react'
import Btn from './ui/Btn'
import Input from './ui/Input'
import ModalDialog from './ui/ModalDialog'
import Segmented from './ui/Segmented'
import Select from './ui/Select'
import { SkeletonGroup } from './ui/Skeleton'
import { notify } from './ui/toast'
import './GamePreferencesEditor.css'

function errorKey(error: unknown) {
  if (!(error instanceof IpcError)) return 'error.actionFailed'
  if (error.code === 'APP_ALREADY_RUNNING') return 'home.busy'
  if (error.code === 'APP_NOT_FOUND') return 'home.missing'
  return errorCodeToKey(error.code) ?? 'error.actionFailed'
}

/** 切换游戏或离开设置页前检查未保存的修改。 */
export interface PreferencesHandle {
  confirmLeave: () => boolean
}

interface Props {
  name: string
  ref?: React.Ref<PreferencesHandle>
  close?: () => void
  running?: boolean
}

type Draft = Record<string, { independent: boolean; value: string }>

/** 首页弹窗与设置页共用编辑器。调用者用游戏标识作为 key 隔离异步请求与草稿。 */
export default function GamePreferencesEditor({ name, ref, close, running }: Props) {
  const { t } = useLocale()
  const [data, setData] = useState<GamePreferences | null>()
  const [draft, setDraft] = useState<Draft>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let stale = false
    void gamePreferences(name)
      .then((result) => {
        if (!stale) setData(result)
      })
      .catch((reason) => {
        if (!stale) setError(errorKey(reason))
      })
    return () => {
      stale = true
    }
  }, [name, reload])

  const values: Record<string, string> = {}
  const overrideChanges: Record<string, string | null> = {}
  if (data) {
    for (const [key, change] of Object.entries(draft)) {
      const override = data.overrides[key]
      if (change.independent) {
        if (override !== change.value) overrideChanges[key] = change.value
      } else if (override !== undefined) overrideChanges[key] = null
      else if (data.fields.find((field) => field.key === key)?.value !== change.value)
        values[key] = change.value
    }
  }
  const dirty = Object.keys(values).length + Object.keys(overrideChanges).length > 0
  function confirmLeave() {
    return !saving && (!dirty || window.confirm(t('gamePreferences.discard')))
  }
  useImperativeHandle(ref, () => ({ confirmLeave }))
  function refresh() {
    if (!confirmLeave()) return
    setData(undefined)
    setDraft({})
    setError(null)
    setReload((n) => n + 1)
  }
  async function save() {
    if (!data || !dirty || saving || running) return
    setSaving(true)
    try {
      const result = await gamePreferences(name, {
        revision: data.revision,
        values,
        expectedOverrides: data.overrides,
        overrideChanges,
      })
      if (!result) {
        setError('home.missing')
        return
      }
      setData(result)
      setDraft({})
      setError(null)
      notify(t('home.saved'), { dismissible: true })
      close?.()
    } catch (reason) {
      const key = errorKey(reason)
      setError(key)
      if (key === 'error.gameSettingsPartial') {
        setDraft(
          Object.fromEntries(Object.entries(draft).filter(([field]) => field in overrideChanges)),
        )
        setData(undefined)
        setReload((n) => n + 1)
      }
    } finally {
      setSaving(false)
    }
  }

  const canSave =
    dirty &&
    data &&
    !saving &&
    !running &&
    error !== 'error.gameSettingsChanged' &&
    error !== 'home.missing'
  const buttons = (
    <>
      {close ? (
        <Btn
          disabled={saving}
          onClick={() => {
            if (confirmLeave()) close()
          }}
        >
          {t('common.cancel')}
        </Btn>
      ) : (
        <Btn disabled={saving || !dirty} onClick={() => setDraft({})}>
          {t('gamePreferences.reset')}
        </Btn>
      )}
      <Btn variant="primary" disabled={!canSave} aria-busy={saving} onClick={() => void save()}>
        {t('common.save')}
      </Btn>
    </>
  )
  const hasIndependentOptions = data?.fields.some((field) => field.independentOptions.length > 0)
  const content = (
    <div className="game-preferences">
      {close && <strong>{name}</strong>}
      {data === undefined && !error && <SkeletonGroup shapes={5} aria-busy="true" />}
      {data === null && <p>{t('home.missing')}</p>}
      {data && (
        <>
          <p>{t(hasIndependentOptions ? 'gamePreferences.hint' : 'home.shared')}</p>
          {!hasIndependentOptions && <p>{t('gamePreferences.unverified')}</p>}
          {['renderer', 'display_index']
            .filter((key) => !data.fields.some((f) => f.key === key))
            .map((key) => (
              <div className="preference-row" key={key}>
                <span>{t('home.' + key)}</span>
                <p>{t('gamePreferences.unsupported')}</p>
              </div>
            ))}
          {data.fields.map((field) => {
            const { key, independentOptions } = field
            const label = t('home.' + key)
            const override = data.overrides[key]
            const current = draft[key] ?? {
              independent: override !== undefined,
              value: override ?? field.value,
            }
            const options = current.independent ? independentOptions : field.options
            const reverting = override !== undefined && !current.independent
            const stale = current.independent && !options.some(([id]) => id === current.value)
            const disabled = saving || reverting || stale
            function change(value: string, independent = current.independent) {
              setDraft((previous) => ({ ...previous, [key]: { value, independent } }))
            }
            return (
              <div className="preference-row" key={key}>
                <div>
                  <span>{label}</span>
                  {hasIndependentOptions && !independentOptions.length && (
                    <p>{t('gamePreferences.fieldUnavailable')}</p>
                  )}
                </div>
                <div className="preference-controls">
                  <Segmented<'shared' | 'independent'>
                    label={t('gamePreferences.source', { field: label })}
                    value={current.independent ? 'independent' : 'shared'}
                    options={[
                      { value: 'shared', label: t('gamePreferences.shared'), disabled: saving },
                      {
                        value: 'independent',
                        label: t('gamePreferences.independent'),
                        disabled: saving || !independentOptions.length,
                      },
                    ]}
                    onChange={(mode) => {
                      const independent = mode === 'independent'
                      if (independent === current.independent) return
                      const next =
                        independentOptions.find(([id]) => id === (override ?? current.value)) ??
                        independentOptions[0]
                      change(independent && next ? next[0] : field.value, independent)
                    }}
                  />
                  <div className="preference-value">
                    {stale ? (
                      <p>{t('gamePreferences.stale')}</p>
                    ) : options.length ? (
                      <Select
                        label={label}
                        value={current.value}
                        disabled={disabled || options.length === 1}
                        options={options.map(([value, text]) => ({
                          value,
                          label:
                            key === 'display_mode' || key === 'vsync' ? t('home.' + value) : text,
                        }))}
                        onChange={(value) => change(value)}
                      />
                    ) : (
                      <Input
                        aria-label={label}
                        disabled={disabled}
                        maxLength={12}
                        value={current.value}
                        onChange={(event) => change(event.target.value)}
                      />
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </>
      )}
      {running && <p>{t('home.busy')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      <div className="preference-actions">
        <Btn variant="ghost" disabled={saving} onClick={refresh}>
          {t('gamePreferences.reload')}
        </Btn>
        {!close && buttons}
      </div>
    </div>
  )
  return close ? (
    <ModalDialog
      open
      title={t('home.preferences')}
      width={660}
      onClose={() => {
        if (confirmLeave()) close()
      }}
      footer={buttons}
    >
      {content}
    </ModalDialog>
  ) : (
    content
  )
}
