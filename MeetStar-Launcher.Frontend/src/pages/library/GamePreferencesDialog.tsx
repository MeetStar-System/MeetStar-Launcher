import { useEffect, useState } from 'react'
import { gamePreferences, type GamePreferences } from '../../api/gamePreferences'
import { errorCodeToKey } from '../../i18n/errorKeys'
import { IpcError } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import ModalDialog from '../../components/ui/ModalDialog'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { notify } from '../../components/ui/toast'

function errorKey(error: unknown) {
  if (!(error instanceof IpcError)) return 'error.actionFailed'
  if (error.code === 'APP_ALREADY_RUNNING') return 'home.busy'
  if (error.code === 'APP_NOT_FOUND') return 'home.missing'
  return errorCodeToKey(error.code) ?? 'error.actionFailed'
}

/** 每次打开都重新读取官启设置，保存冲突时保留草稿供用户核对。 */
export default function GamePreferencesDialog({
  name,
  close,
}: {
  name: string
  close: () => void
}) {
  const { t } = useLocale()
  const [data, setData] = useState<GamePreferences | null>()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState<ReturnType<typeof errorKey> | null>(null)
  const [saving, setSaving] = useState(false)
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
  }, [name])
  async function save() {
    if (!data || saving) return
    setSaving(true)
    try {
      const result = await gamePreferences(name, { revision: data.revision, values: draft })
      if (!result) {
        setError('home.missing')
        return
      }
      notify(t('home.saved'), { dismissible: true })
      close()
    } catch (reason) {
      setError(errorKey(reason))
    } finally {
      setSaving(false)
    }
  }
  const dirty = data?.fields.some((field) => field.key in draft && field.value !== draft[field.key])
  return (
    <ModalDialog
      open
      title={t('home.preferences')}
      width={490}
      onClose={() => {
        if (!saving) close()
      }}
      footer={
        <>
          <Btn disabled={saving} onClick={close}>
            {t('common.cancel')}
          </Btn>
          <Btn
            variant="primary"
            disabled={!dirty || saving || error === 'error.gameSettingsChanged'}
            aria-busy={saving}
            onClick={() => void save()}
          >
            {t('common.save')}
          </Btn>
        </>
      }
    >
      {!data &&
        !error &&
        (data === null ? (
          <p>{t('home.missing')}</p>
        ) : (
          <SkeletonGroup shapes={5} aria-busy="true" />
        ))}
      {data && (
        <div className="game-preferences">
          <strong>{name}</strong>
          <p>{t('home.shared')}</p>
          {data.fields.map(({ key, value, options }) => {
            const current = draft[key] ?? value
            function change(next: string) {
              setDraft((previous) => ({ ...previous, [key]: next }))
            }
            return (
              <label key={key}>
                <span>{t('home.' + key)}</span>
                {options.length ? (
                  <select
                    disabled={saving || options.length === 1}
                    value={current}
                    onChange={(event) => change(event.target.value)}
                  >
                    {options.map(([id, label]) => (
                      <option value={id} key={id}>
                        {key === 'display_mode' || key === 'vsync' ? t('home.' + id) : label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    disabled={saving}
                    maxLength={12}
                    value={current}
                    onChange={(event) => change(event.target.value)}
                  />
                )}
              </label>
            )
          })}
        </div>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </ModalDialog>
  )
}
