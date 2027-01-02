import { useState, useEffect } from 'react'
import { loadMods } from '../../api/mods'
import { useLocale } from '../../i18n/react'
import { notify } from '../../components/ui/toast'
import Btn from '../../components/ui/Btn'
import ModalDialog from '../../components/ui/ModalDialog'
import Select from '../../components/ui/Select'
import Input from '../../components/ui/Input'
import { pickExecutable } from '../../api/bridge'
import { saveInstance, selectInstance, removeInstance } from '../../api/diagnostics'
import type { LauncherApp } from '../../types'

/** 实例编辑只提交启动器持有的选项，玩家数据目录沿用适配器规则。 */
export default function Instances({
  game,
  apps,
  busy,
  select,
  canLeave,
}: {
  game: LauncherApp
  apps: LauncherApp[]
  busy: boolean
  select: (name: string | null) => void
  canLeave: () => boolean
}) {
  const { t } = useLocale()
  const [packs, setPacks] = useState<string[] | null>()
  const [draft, setDraft] = useState<LauncherApp | null>(null)
  const [removing, setRemoving] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const editing = !!draft && !game.gameId?.startsWith('local:')
  useEffect(() => {
    if (!editing) return
    let stale = false
    setPacks(undefined)
    void loadMods(game.name).then(
      (result) => {
        if (!stale) setPacks(result.packs.map((pack) => pack.name))
      },
      () => {
        if (!stale) setPacks(null)
      },
    )
    return () => {
      stale = true
    }
  }, [editing, game.name])
  const group = apps.filter((a) => a.gameId === game.gameId && a.instanceId)
  if (!game.instanceId) return null
  function edit(create: boolean) {
    setError(false)
    setDraft(
      create ? { gameId: game.gameId, name: '', executablePath: game.executablePath } : { ...game },
    )
  }
  async function commit(id?: string) {
    if (saving || busy || !canLeave()) return
    setSaving(true)
    setError(false)
    try {
      if (removing) {
        await removeInstance(game.instanceId!)
        setRemoving(false)
        select(group.find((a) => a.instanceId !== game.instanceId)?.name ?? null)
      } else {
        const next = id ?? (await saveInstance(draft!)).instanceId!
        const name = await selectInstance(next)
        setDraft(null)
        select(name)
      }
    } catch {
      setError(true)
      if (!draft && !removing) notify(t('instance.failure'), { dismissible: true })
    } finally {
      setSaving(false)
    }
  }
  function close() {
    if (!saving) {
      setDraft(null)
      setRemoving(false)
      setError(false)
    }
  }
  async function choose() {
    try {
      const executablePath = await pickExecutable()
      if (executablePath) setDraft((old) => old && { ...old, executablePath })
    } catch {
      setError(true)
    }
  }
  return (
    <>
      <div className="preference-row">
        <span>{t('instance.title')}</span>
        <div className="diagnostic-actions">
          <Select
            label={t('instance.title')}
            value={game.instanceId}
            disabled={saving || busy}
            options={group.map((a) => ({
              value: a.instanceId!,
              label: a.version ? a.name + ' · ' + a.version : a.name,
            }))}
            onChange={(id) => void commit(id)}
          />
          <Btn disabled={saving || busy} onClick={() => edit(true)}>
            {t('instance.create')}
          </Btn>
          <Btn disabled={saving || busy} onClick={() => edit(false)}>
            {t('instance.edit')}
          </Btn>
          <Btn
            disabled={saving || busy}
            onClick={() => {
              setError(false)
              setRemoving(true)
            }}
          >
            {t('instance.remove')}
          </Btn>
          <Btn
            onClick={() =>
              window.dispatchEvent(new CustomEvent('msl-diagnostics', { detail: game.name }))
            }
          >
            {t('diag.title')}
          </Btn>
        </div>
      </div>
      <ModalDialog
        open={!!draft || removing}
        title={t(
          removing ? 'instance.remove' : draft?.instanceId ? 'instance.edit' : 'instance.create',
        )}
        onClose={close}
        footer={
          <>
            <Btn data-dialog-cancel onClick={close} disabled={saving}>
              {t('common.cancel')}
            </Btn>
            <Btn
              variant="primary"
              disabled={busy || saving || (!!draft && !draft.name.trim())}
              onClick={() => void commit()}
            >
              {t(removing ? 'instance.remove' : 'common.save')}
            </Btn>
          </>
        }
      >
        {removing ? (
          <p>{t('instance.confirm', { name: game.name })}</p>
        ) : (
          draft && (
            <div className="diagnostic-list">
              <label>
                {t('instance.name')}
                <Input
                  value={draft.name}
                  maxLength={80}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <Btn onClick={() => void choose()} disabled={saving}>
                {t('instance.path')}
              </Btn>
              <span>{draft.executablePath}</span>
              <label>
                {t('instance.args')}
                <Input
                  value={draft.arguments ?? ''}
                  onChange={(e) => setDraft({ ...draft, arguments: e.target.value })}
                />
              </label>
              {editing && (
                <>
                  {t('instance.pack')}
                  {packs === undefined ? (
                    <span role="status">{t('common.loading')}</span>
                  ) : packs === null ? (
                    <p role="alert">{t('error.modIo')}</p>
                  ) : (
                    <Select
                      label={t('instance.pack')}
                      value={draft.preferredPack ?? ''}
                      options={[
                        { value: '', label: t('instance.follow') },
                        ...Array.from(
                          new Set([
                            ...packs,
                            ...(draft.preferredPack ? [draft.preferredPack] : []),
                          ]),
                        ).map((name) => ({ value: name, label: name })),
                      ]}
                      onChange={(value) => setDraft({ ...draft, preferredPack: value || null })}
                    />
                  )}
                </>
              )}
              <p className="note">{t('instance.shared')}</p>
            </div>
          )
        )}
        {error && <p role="alert">{t('instance.failure')}</p>}
      </ModalDialog>
    </>
  )
}
