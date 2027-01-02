import { ConfirmAction, Contents } from './CollectionDialogs'
import { useEffect, useState } from 'react'
import { invokeCommand } from '../../api/ipc'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import Input from '../../components/ui/Input'
import Checkbox from '../../components/ui/Checkbox'
import LoadingBar from '../../components/ui/LoadingBar'
import Segmented from '../../components/ui/Segmented'
import { notify } from '../../components/ui/toast'
import CollectionRequirements, { type Requirements, validVersion } from './CollectionRequirements'
import CollectionPresets, { type Preset } from './CollectionPresets'
import './CollectionAuthor.css'

type Info = Partial<Requirements> & {
  id: string
  name: string
  author: string
  description: string
  version: string
  defaultPackId: string
  coverHash?: string
}
type Project = {
  bundle: { gameId: string; formatVersion: number; cover?: string; info: Info; packs: Preset[] }
  offline: boolean
}
type Editor = { project: Project; revision: string | null }
type Summary = { name: string; id: string; version: string; count: number; revision: string }
type Index = { gameId: string; projects: Summary[]; damaged: number }
type Props = {
  game: string
  seed: string
  back: () => void
  sources: { id: string; name: string }[]
  available: Map<string, string>
  locked: boolean
  perform: (fn: () => Promise<void>) => Promise<void>
}
type Tab = 'info' | 'packs' | 'publish'
const drafts = new Map<string, Editor>()

function request<T>(game: string, operation: object): Promise<T> {
  return invokeCommand('collections', { game, request: { action: 'author', operation } })
}
function fresh(gameId: string): Editor {
  return {
    revision: null,
    project: {
      offline: false,
      bundle: {
        gameId,
        formatVersion: 1,
        packs: [],
        info: {
          id: '',
          name: '',
          author: '',
          description: '',
          version: '1.0.0',
          defaultPackId: '',
        },
      },
    },
  }
}
export default function CollectionAuthor({
  game,
  seed,
  back,
  sources,
  available,
  locked,
  perform,
}: Props) {
  const { t } = useLocale()
  const [index, setIndex] = useState<Index>()
  const [editor, setEditor] = useState<Editor>()
  const [tab, setTab] = useState<Tab>('info')
  const [error, setError] = useState(false)
  const [reload, setReload] = useState(0)
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    let live = true
    async function load() {
      const result = await request<Index>(game, { action: 'list' })
      const initial =
        seed && !reload && !drafts.has(game)
          ? seed === '@new'
            ? fresh(result.gameId)
            : await request<Editor>(game, { action: 'fromInstalled', id: seed })
          : undefined
      if (live) {
        setIndex(result)
        if (initial) {
          setEditor(initial)
          setDirty(true)
          drafts.set(game, initial)
        }
      }
    }
    void load().catch(() => {
      if (live) setError(true)
    })
    return () => {
      live = false
    }
  }, [game, seed, reload])
  function act(fn: () => Promise<void>) {
    setError(false)
    void perform(async () => {
      try {
        await fn()
      } catch {
        setError(true)
      }
    })
  }
  function refresh() {
    setIndex(undefined)
    setReload((n) => n + 1)
    setError(false)
  }
  const warning = error && <p role="alert">{t('author.failed')}</p>
  const loading = locked && <LoadingBar label={t('common.loading')} width={280} />
  if (!index)
    return error ? (
      <section>
        {warning}
        <footer>
          <Btn onClick={back}>{t('collections.back')}</Btn>
          <Btn onClick={refresh}>{t('collections.retry')}</Btn>
        </footer>
      </section>
    ) : (
      <LoadingBar label={t('common.loading')} width={280} />
    )
  function open(next: Editor, unsaved = false) {
    setEditor(next)
    setTab('info')
    setError(false)
    setDirty(unsaved)
    if (unsaved) drafts.set(game, next)
  }
  if (!editor) {
    const draft = drafts.get(game)
    return (
      <section className="collection-author">
        <header>
          <h2>{t('author.title')}</h2>
          <Btn disabled={locked} onClick={back}>
            {t('collections.back')}
          </Btn>
          <Btn
            variant="primary"
            disabled={locked || !!draft}
            onClick={() => open(fresh(index.gameId), true)}
          >
            {t('author.create')}
          </Btn>
        </header>
        {loading}
        {warning}
        {!!index.damaged && <p role="alert">{t('author.damaged')}</p>}
        <p>{t('author.hint')}</p>
        {draft && (
          <header>
            <strong>
              {draft.project.bundle.info.name || t('author.unsaved')}
              <small>{t('author.temporary')}</small>
            </strong>
            <Btn disabled={locked} onClick={() => open(draft, true)}>
              {t('author.resume')}
            </Btn>
            <ConfirmAction
              disabled={locked}
              label={t('author.drop')}
              description={t('author.discard')}
              onConfirm={() => {
                drafts.delete(game)
                refresh()
              }}
            />
          </header>
        )}
        {!index.projects.length && !draft && <p>{t('author.none')}</p>}
        {index.projects.map((row) => (
          <div className="collection-row" key={row.id}>
            <span>
              {row.name} · {row.version}
              <small>
                {row.id} · {t('author.presets')} {row.count}
              </small>
            </span>
            <Btn
              disabled={locked || !!draft}
              onClick={() =>
                act(async () => open(await request<Editor>(game, { action: 'open', id: row.id })))
              }
            >
              {t('collections.edit')}
            </Btn>
            <Btn
              disabled={locked || !!draft}
              onClick={() =>
                act(async () => {
                  const next = await request<Editor>(game, { action: 'open', id: row.id })
                  next.project.bundle.info.id = ''
                  next.revision = null
                  open(next, true)
                })
              }
            >
              {t('author.duplicate')}
            </Btn>
            <ConfirmAction
              disabled={locked || !!draft}
              label={t('author.delete')}
              description={t('author.deleteHint', { name: row.name })}
              onConfirm={() => {
                act(async () =>
                  setIndex(
                    await request<Index>(game, {
                      action: 'delete',
                      id: row.id,
                      revision: row.revision,
                    }),
                  ),
                )
              }}
            />{' '}
          </div>
        ))}
      </section>
    )
  }
  const { project, revision } = editor
  const { bundle, offline } = project
  const { info, packs, cover } = bundle
  function update(patch: Partial<Project['bundle']>, files = offline) {
    openDraft({ revision, project: { bundle: { ...bundle, ...patch }, offline: files } })
  }
  function openDraft(next: Editor) {
    setError(false)
    setEditor(next)
    setDirty(true)
    drafts.set(game, next)
  }
  const duplicate = !revision && index.projects.some((row) => row.id === info.id)
  const valid =
    !!info.name.trim() &&
    info.name.trim() === info.name &&
    !!info.version.trim() &&
    info.version === info.version.trim() &&
    /^[a-zA-Z0-9_-]{1,64}$/.test(info.id) &&
    !duplicate &&
    new TextEncoder().encode(info.author).length <= 256 &&
    new TextEncoder().encode(info.description).length <= 4096 &&
    validVersion(info.gameVersion ?? '') &&
    packs.length > 0 &&
    packs.every((p) => p.name.trim() && p.name === p.name.trim())
  const canEmbed =
    bundle.gameId !== 'cities_skylines' && packs.some((p) => p.locks && p.mods.length)
  const resources = new Set(packs.flatMap((p) => p.mods))
  function save(publish: boolean) {
    act(async () => {
      let saved = revision
      if (dirty || !saved) {
        const next = await request<Editor>(game, { action: 'save', project, revision })
        saved = next.revision
        setEditor(next)
        setDirty(false)
        drafts.delete(game)
        notify(t('author.saved'))
      }
      if (
        publish &&
        (await request<boolean | null>(game, { action: 'export', id: info.id, revision: saved }))
      )
        notify(t('collections.done'))
    })
  }
  return (
    <section className="collection-author">
      <header>
        <h2>
          {info.name || t('author.create')} {dirty && <small>{t('author.unsaved')}</small>}
        </h2>
        <Btn
          disabled={locked}
          onClick={() => {
            setEditor(undefined)
            refresh()
          }}
        >
          {t('author.title')}
        </Btn>
        <Btn variant="primary" disabled={locked || !valid || !dirty} onClick={() => save(false)}>
          {t('author.save')}
        </Btn>
      </header>
      <Segmented<Tab>
        label={t('author.title')}
        value={tab}
        disabled={locked}
        onChange={setTab}
        options={[
          { value: 'info', label: t('author.info') },
          { value: 'packs', label: t('author.presets') },
          { value: 'publish', label: t('author.publish') },
        ]}
      />
      {loading}
      {warning}
      {tab === 'info' ? (
        <>
          <div className="author-info">
            <div className="author-cover">
              {cover ? (
                <img alt="" src={'data:image/jpeg;base64,' + cover} />
              ) : (
                <strong>{t('author.cover')}</strong>
              )}
              <footer>
                <Btn
                  disabled={locked}
                  onClick={() =>
                    act(async () => {
                      const data = await invokeCommand<string | null>('collections', {
                        game,
                        request: { action: 'pickCover' },
                      })
                      if (data) update({ cover: data })
                    })
                  }
                >
                  {t('collections.pickCover')}
                </Btn>
                {cover && (
                  <Btn disabled={locked} onClick={() => update({ cover: undefined })}>
                    {t('collections.clearCover')}
                  </Btn>
                )}
              </footer>
            </div>
            <div className="collection-fields">
              {(['name', 'id', 'version', 'author', 'description'] as const).map((k) => (
                <label key={k}>
                  {t(`collections.${k}`)}
                  <Input
                    disabled={locked || (!!revision && k === 'id')}
                    maxLength={
                      { name: 100, id: 64, version: 64, author: 256, description: 4096 }[k]
                    }
                    value={info[k]}
                    invalid={
                      k === 'id' &&
                      (duplicate || (!!info.id && !/^[a-zA-Z0-9_-]{1,64}$/.test(info.id)))
                    }
                    onChange={(e) => update({ info: { ...info, [k]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          </div>
          <p>{t(duplicate ? 'author.duplicateId' : 'author.idHint')}</p>
          <CollectionRequirements
            game={game}
            value={info}
            change={(next) => update({ info: { ...info, ...next } })}
            locked={locked}
          />
          <footer>
            <Btn disabled={locked} onClick={() => setTab('packs')}>
              {t('author.presets')}
            </Btn>
          </footer>
        </>
      ) : tab === 'packs' ? (
        <CollectionPresets
          locked={locked}
          sources={sources}
          available={available}
          packs={packs}
          defaultPackId={info.defaultPackId}
          update={(next) =>
            update(
              { packs: next.packs, info: { ...info, defaultPackId: next.defaultPackId } },
              false,
            )
          }
          copy={(id, done) =>
            act(async () => done(await request<Preset>(game, { action: 'preset', id })))
          }
        />
      ) : (
        <>
          <header>
            <h2>
              {info.name} · {info.version}
            </h2>
            <strong>{t('mods.packSize', { count: resources.size })}</strong>
          </header>
          {packs.map((p) => (
            <div className="collection-row" key={p.id}>
              <span>
                {p.name} · {t('mods.packSize', { count: p.mods.length })}{' '}
                {p.id === info.defaultPackId && t('collections.default')}{' '}
                {p.locks && t('mods.locked')}
              </span>
              <Contents name={p.name} mods={p.mods} available={available} />
            </div>
          ))}
          <label className="collection-row">
            <Checkbox
              disabled={locked || !canEmbed}
              checked={canEmbed && offline}
              onChange={(e) => update({}, e.target.checked)}
            />
            {t('collections.embed')}
          </label>
          <p>{t(canEmbed ? 'collections.embedHint' : 'collections.lockHint')}</p>
          {!valid && <p role="alert">{t('author.incomplete')}</p>}
          <footer>
            <Btn variant="primary" disabled={locked || !valid} onClick={() => save(true)}>
              {t('author.saveExport')}
            </Btn>
          </footer>
        </>
      )}
    </section>
  )
}
