import ModalDialog from '../../components/ui/ModalDialog'
import Btn from '../../components/ui/Btn'
import CollectionSettings, { type SettingsEditor } from './CollectionSettings'
import { useRef, useEffect, useState } from 'react'
import { gameOptions, type GameOptions } from '../../api/gameOptions'
import { invokeCommand } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import Checkbox from '../../components/ui/Checkbox'
import LoadingBar from '../../components/ui/LoadingBar'
import Input from '../../components/ui/Input'

type Dlc = { id: string; name: string }
export type Requirements = { gameVersion: string; requiredDlc: Dlc[] }
type Environment = {
  debug?: boolean
  gameId: string
  version: string | null
  items?: GameOptions['items']
}
export function matchesVersion(required: string, local?: string | null): boolean | null {
  const actual = local?.match(/^v?(\d+(?:\.\d+)*)(?:\s|$)/i)?.[1]
  if (!actual) return null
  return required.endsWith('.*') ? actual.startsWith(required.slice(0, -1)) : required === actual
}

export default function CollectionRequirements({
  game,
  value,
  change,
  editor,
  locked,
}: {
  game: string
  value: Partial<Requirements>
  change?: (next: Requirements) => void
  editor?: SettingsEditor
  locked?: boolean
}) {
  const { t } = useLocale()
  const trigger = useRef<HTMLButtonElement>(null)
  const [selection, setSelection] = useState<Dlc[]>()
  const [env, setEnv] = useState<Environment>()
  const { gameVersion = '', requiredDlc = [] } = value
  const needed = !!(editor || change || gameVersion || requiredDlc.length)
  useEffect(() => {
    if (!needed) return
    let live = true
    async function load() {
      const current = await invokeCommand<Environment>('collections', {
        game,
        request: { action: 'environment' },
      }).catch(() => ({ gameId: '', version: null }))
      const items =
        current.gameId === 'cities_skylines'
          ? undefined
          : await gameOptions(game).then(
              (data) => data.items,
              () => undefined,
            )
      if (live) setEnv({ ...current, items })
    }
    void load()
    return () => {
      live = false
    }
  }, [game, needed])
  if (!needed) return null
  if (env?.gameId === 'cities_skylines' && !change && !gameVersion && !requiredDlc.length)
    return null
  if (!env) return <LoadingBar label={t('common.loading')} width={260} />
  const match = matchesVersion(gameVersion, env.version)
  const invalid = !!gameVersion && !validVersion(gameVersion)
  return (
    <div className="collection-requirements">
      {change && (
        <label>
          {t('collections.gameVersion')}
          <Input
            disabled={locked}
            value={gameVersion}
            placeholder="1.37.*"
            invalid={invalid}
            onChange={(e) =>
              change({ requiredDlc, gameVersion: e.target.value.trim().replace(/^v/i, '') })
            }
          />
        </label>
      )}
      {invalid && <p role="alert">{t('collections.versionHint')}</p>}
      {(gameVersion || change) && (
        <div className="collection-status">
          <span>
            {t('collections.localVersion')} · {env.version || t('collections.unknown')}
          </span>
          {gameVersion && !invalid && (
            <strong data-warn={match === false}>
              {gameVersion} ·{' '}
              {t(
                match === null
                  ? 'collections.unknown'
                  : match
                    ? 'collections.match'
                    : 'collections.mismatch',
              )}
            </strong>
          )}
        </div>
      )}
      {change && env.gameId !== 'cities_skylines' && (
        <>
          <Btn ref={trigger} disabled={locked} onClick={() => setSelection(requiredDlc)}>
            {t('collections.requiredDlc')} ({requiredDlc.length})
          </Btn>
          <ModalDialog
            originRef={trigger}
            open={!!selection}
            title={t('collections.requiredDlc')}
            onClose={() => setSelection(undefined)}
            footer={
              <>
                <Btn onClick={() => setSelection(undefined)}>{t('common.cancel')}</Btn>
                <Btn
                  variant="primary"
                  disabled={locked}
                  onClick={() => {
                    if (selection) change({ gameVersion, requiredDlc: selection })
                    setSelection(undefined)
                  }}
                >
                  {t('common.confirm')}
                </Btn>
              </>
            }
          >
            {!env.items?.length && (
              <p>{t(env.items ? 'collections.none' : 'collections.unknown')}</p>
            )}
            <div className="collection-dlc">
              {env.items?.map(({ id, name }) => (
                <label key={id}>
                  <Checkbox
                    disabled={locked}
                    checked={!!selection?.some((d) => d.id === id)}
                    onChange={(e) =>
                      setSelection(
                        e.target.checked
                          ? [...(selection ?? []), { id, name }]
                          : selection?.filter((d) => d.id !== id),
                      )
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </ModalDialog>
        </>
      )}
      {!change && requiredDlc.length > 0 && (
        <>
          <strong>{t('collections.requiredDlc')}</strong>
          {requiredDlc.map((d) => {
            const item = env.items?.find((item) => item.id.toLowerCase() === d.id.toLowerCase())
            const status = !env.items
              ? 'collections.unknown'
              : !item
                ? 'collections.absent'
                : item.enabled === null
                  ? 'collections.integrated'
                  : item.enabled
                    ? 'collections.enabled'
                    : 'collections.disabled'
            return (
              <div className="collection-status" key={d.id}>
                <span title={d.id}>{item?.name || d.name}</span>
                <strong data-warn={!!env.items && (!item || item.enabled === false)}>
                  {t(status)}
                </strong>
              </div>
            )
          })}
        </>
      )}
      {editor && env.gameId && env.gameId !== 'cities_skylines' && (
        <CollectionSettings {...editor} items={env.items} debug={env.debug} locked={locked} />
      )}
    </div>
  )
}
export function validVersion(version: string): boolean {
  return version.length <= 64 && (!version || /^\d+(?:\.\d+)*(?:\.\*)?$/.test(version))
}
