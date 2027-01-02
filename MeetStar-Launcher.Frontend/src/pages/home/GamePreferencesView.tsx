import { useEffect, useImperativeHandle, useRef, useState } from 'react'
import { gamePreferences, type GamePreferences } from '../../api/gamePreferences'
import { errorCodeToKey } from '../../i18n/errorKeys'
import { IpcError } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import Input from '../../components/ui/Input'
import IconButton from '../../components/ui/IconButton'
import Select from '../../components/ui/Select'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import ModDirectories from './ModDirectories'
import './GamePreferencesView.css'

function errorKey(error: unknown) {
  if (!(error instanceof IpcError)) return 'error.actionFailed'
  if (error.code === 'APP_ALREADY_RUNNING') return 'home.busy'
  if (error.code === 'APP_NOT_FOUND') return 'home.missing'
  return errorCodeToKey(error.code) ?? 'error.actionFailed'
}

/** 切换游戏或离开设置页前等待当前写入结束。 */
export interface PreferencesHandle {
  confirmLeave: () => boolean
}

interface Props {
  memoryOnly?: boolean
  memorySettings?: React.ReactNode
  name: string
  instanceId?: string
  ref?: React.Ref<PreferencesHandle>
  onBack: () => void
  debugOnly?: boolean
  developerMode?: boolean
  shared?: boolean
  running?: boolean
}

/** 当前游戏的设置页。游戏或配置来源改变时通过 key 隔离异步响应。 */
export default function GamePreferencesView({
  name,
  instanceId,
  ref,
  onBack,
  running,
  debugOnly,
  memorySettings,
  memoryOnly,
  developerMode,
  shared = true,
}: Props) {
  const { t } = useLocale()
  const [data, setData] = useState<GamePreferences | null>()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [reading, setReading] = useState(true)
  const pending = useRef(false)
  const [changingPaths, setChangingPaths] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (memoryOnly) return
    let stale = false
    void gamePreferences(name, undefined, instanceId)
      .then((result) => {
        if (stale) return
        setData(result)
        setReading(false)
      })
      .catch((reason) => {
        if (stale) return
        setError(errorKey(reason))
        setReading(false)
      })
    return () => {
      stale = true
    }
  }, [name, instanceId, reload, memoryOnly])

  useImperativeHandle(ref, () => ({ confirmLeave: () => !pending.current && !changingPaths }))
  function refresh() {
    if (pending.current || reading) return
    setReading(true)
    setError(null)
    setReload((n) => n + 1)
  }
  async function save(key: string, value: string) {
    if (!data || reading || pending.current || running || !shared) return
    const debug = key === 'debugMode'
    const current = debug
      ? (data.overrides.debugMode ?? 'follow')
      : data.fields.find((field) => field.key === key)?.value
    if (current === value) return
    pending.current = true
    setSaving(true)
    setError(null)
    try {
      const result = await gamePreferences(
        name,
        {
          revision: data.revision,
          values: debug ? {} : { [key]: value },
          ...(debug ? { overrideChanges: { debugMode: value === 'follow' ? null : value } } : {}),
          expectedOverrides: data.overrides,
        },
        instanceId,
      )
      setData(result)
    } catch (reason) {
      setError(errorKey(reason))
      setData(undefined)
      setReading(true)
      setReload((n) => n + 1)
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return (
    <section
      className="game-preferences"
      aria-labelledby={debugOnly ? undefined : 'preferences-title'}
    >
      {!debugOnly && (
        <header className="preferences-heading">
          <IconButton
            icon="chevron-left"
            label={t('gamePreferences.back')}
            disabled={saving || changingPaths}
            onClick={() => {
              if (!pending.current) onBack()
            }}
          />
          <h1 className="page-title" id="preferences-title">
            {t('home.preferences')}
          </h1>
          <span className="preferences-game">{name}</span>
          {!memoryOnly && (
            <div className="preference-controls">
              <IconButton
                icon="refresh"
                label={t('gamePreferences.reload')}
                busy={reading}
                disabled={saving || reading}
                onClick={refresh}
              />
            </div>
          )}
        </header>
      )}
      <div className="preferences-panel" inert={changingPaths} aria-busy={!memoryOnly && reading}>
        {!memoryOnly && (
          <div className="preference-actions">
            {!debugOnly && (
              <p>{t(shared ? 'gamePreferences.shared' : 'gamePreferences.independent')}</p>
            )}
            {saving && <span role="status">{t('gamePreferences.saving')}</span>}
          </div>
        )}
        {!debugOnly && memorySettings}
        {!memoryOnly && data === undefined && !error && (
          <SkeletonGroup handoff shapes={5} aria-busy="true" />
        )}
        {data === null && <p>{t('home.missing')}</p>}
        {data && (
          <>
            {debugOnly ? (
              <div className="preference-row" inert={reading}>
                <span>{t('gamePreferences.debugMode')}</span>
                {data.debugSupported ? (
                  <div className="preference-controls">
                    <div className="preference-value">
                      <Select
                        label={t('gamePreferences.debugMode')}
                        value={data.overrides.debugMode ?? 'follow'}
                        disabled={saving || running || !shared}
                        options={[
                          {
                            value: 'follow',
                            label: t(
                              developerMode
                                ? 'gamePreferences.followOn'
                                : 'gamePreferences.followOff',
                            ),
                          },
                          { value: 'on', label: t('gamePreferences.alwaysOn') },
                          { value: 'off', label: t('gamePreferences.alwaysOff') },
                        ]}
                        onChange={(value) => void save('debugMode', value)}
                      />
                    </div>
                  </div>
                ) : (
                  <p>{t('gamePreferences.debugUnavailable')}</p>
                )}
              </div>
            ) : (
              <>
                {' '}
                {['renderer', 'display_index']
                  .filter((key) => !data.fields.some((f) => f.key === key))
                  .map((key) => (
                    <div className="preference-row" key={key}>
                      <span>{t('home.' + key)}</span>
                      <p>{t('gamePreferences.unsupported')}</p>
                    </div>
                  ))}
                {data.fields.map((field) => {
                  const { key, options, value } = field
                  const label = t('home.' + key)
                  const disabled = saving || running || !shared || data.overrides[key] !== undefined
                  return (
                    <div className="preference-row" key={key} inert={reading}>
                      <span>{label}</span>
                      <div className="preference-controls">
                        <div className="preference-value">
                          {options.length ? (
                            <Select
                              label={label}
                              value={value}
                              disabled={disabled || options.length === 1}
                              options={options.map(([id, text]) => ({
                                value: id,
                                label:
                                  key === 'display_mode' || key === 'vsync'
                                    ? t('home.' + id)
                                    : text,
                              }))}
                              onChange={(next) => void save(key, next)}
                            />
                          ) : (
                            <Input
                              key={data.revision}
                              aria-label={label}
                              disabled={disabled}
                              maxLength={12}
                              defaultValue={value}
                              onBlur={(event) => void save(key, event.currentTarget.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' && !event.nativeEvent.isComposing)
                                  event.currentTarget.blur()
                              }}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
                {Object.keys(data.overrides).some((key) => key !== 'debugMode') && (
                  <p role="alert">{t('error.gameSettingsArgument')}</p>
                )}
              </>
            )}{' '}
          </>
        )}
        {running && <p>{t('home.busy')}</p>}
        {error && <p role="alert">{t(error)}</p>}
      </div>
      {!debugOnly && !memoryOnly && (
        <ModDirectories
          game={name}
          canMigrate={shared && !running}
          saving={saving}
          onBusy={setChangingPaths}
        />
      )}
    </section>
  )
}
