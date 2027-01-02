import Checkbox from '../../components/ui/Checkbox'
import { usePackDrag } from './usePackDrag'
import { useLayoutMotion } from '../../motion'
import { ConfirmAction } from './CollectionDialogs'
import { useState } from 'react'
import { useLocale } from '../../i18n/react'
import Input from '../../components/ui/Input'
import Btn from '../../components/ui/Btn'
import Select from '../../components/ui/Select'
import SearchInput from '../../components/ui/SearchInput'
import IconButton from '../../components/ui/IconButton'

export type Preset = {
  id: string
  name: string
  mods: string[]
  locks: Record<string, string> | null
}
export type Presets = { packs: Preset[]; defaultPackId: string }
type Props = Presets & {
  locked: boolean
  sources: { id: string; name: string }[]
  available: Map<string, string>
  update: (value: Presets) => void
  copy: (id: string, done: (p: Preset) => void) => void
}

export function move<T>(items: T[], index: number, delta: number): T[] {
  const dest = index + delta
  if (index < 0 || index >= items.length || dest < 0 || dest >= items.length) return items
  const result = [...items]
  result.splice(dest, 0, ...result.splice(index, 1))
  return result
}

export default function CollectionPresets({
  packs,
  defaultPackId,
  locked,
  sources,
  available,
  update,
  copy,
}: Props) {
  const { t } = useLocale()
  const [selected, setSelected] = useState(defaultPackId)
  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(60)
  const active = packs.find((p) => p.id === selected) ?? packs[0]
  function change(next: Preset) {
    update({ defaultPackId, packs: packs.map((p) => (p.id === next.id ? next : p)) })
  }
  function add(preset: Preset) {
    const id = packs.some((p) => p.id === preset.id) ? crypto.randomUUID() : preset.id
    setSelected(id)
    update({ defaultPackId: defaultPackId || id, packs: [...packs, { ...preset, id }] })
  }
  function remove() {
    const rest = packs.filter((p) => p !== active)
    const id = rest[0]?.id ?? ''
    update({ packs: rest, defaultPackId: active.id === defaultPackId ? id : defaultPackId })
    setSelected(id)
  }
  const layout = useLayoutMotion(!!active, '.author-mod[data-layout-key]', Infinity, true)
  const chosen = new Set(active?.mods)
  const matches = Array.from(available).filter(
    ([id, name]) =>
      !chosen.has(id) && (name + ' ' + id).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const { row: dragRow, check } = usePackDrag(
    active?.mods ?? [],
    locked || !!active?.locks,
    true,
    (mods) => {
      if (active) change({ ...active, mods })
    },
    matches.slice(0, limit).map(([id]) => id),
    JSON.stringify([active?.id, query]),
    2000,
  )
  function arrows(index: number, length: number, shift: (by: number) => void, name: string) {
    return (
      <>
        <IconButton
          icon="arrow-up"
          label={t('author.up') + ' · ' + name}
          disabled={locked || !index}
          onClick={() => shift(-1)}
        />
        <IconButton
          icon="arrow-down"
          label={t('author.down') + ' · ' + name}
          disabled={locked || index === length - 1}
          onClick={() => shift(1)}
        />
      </>
    )
  }
  return (
    <>
      <header>
        <Btn
          disabled={locked || packs.length >= 64}
          onClick={() =>
            add({
              id: crypto.randomUUID(),
              name: t('author.presetName', { number: packs.length + 1 }),
              mods: [],
              locks: null,
            })
          }
        >
          {t('author.addPreset')}
        </Btn>
        {!!sources.length && (
          <>
            <Select
              label={t('author.source')}
              options={sources.map((s) => ({ value: s.id, label: s.name }))}
              disabled={locked}
              value={source}
              onChange={setSource}
            />
            <Btn
              disabled={locked || !source || packs.length >= 64}
              onClick={() => copy(source, add)}
            >
              {t('author.copy')}
            </Btn>
          </>
        )}
      </header>
      {!!sources.length && <p>{t('author.copyHint')}</p>}
      {!active ? (
        <p>{t('author.empty')}</p>
      ) : (
        <>
          <div className="author-preset-list">
            {packs.map((p, i) => (
              <div className="collection-status" key={p.id}>
                <Btn
                  disabled={locked}
                  variant={p === active ? 'primary' : undefined}
                  onClick={() => setSelected(p.id)}
                >
                  {p.name || t('author.preset')} · {p.mods.length}
                </Btn>
                {p.id === defaultPackId ? (
                  <strong>{t('collections.default')}</strong>
                ) : (
                  <Btn disabled={locked} onClick={() => update({ packs, defaultPackId: p.id })}>
                    {t('author.makeDefault')}
                  </Btn>
                )}
                <div>
                  {arrows(
                    i,
                    packs.length,
                    (by) => update({ defaultPackId, packs: move(packs, i, by) }),
                    p.name,
                  )}
                </div>
              </div>
            ))}
          </div>
          <header>
            <label>
              {t('author.preset')}
              <Input
                disabled={locked}
                maxLength={100}
                value={active.name}
                onChange={(e) => change({ ...active, name: e.target.value })}
              />
            </label>
            <Btn
              disabled={locked || packs.length >= 64}
              onClick={() => add({ ...active, name: active.name.slice(0, 94) + ' (2)' })}
            >
              {t('author.duplicate')}
            </Btn>
            <ConfirmAction
              disabled={locked}
              label={t('author.remove')}
              description={t('author.removeConfirm')}
              onConfirm={remove}
            />
          </header>
          {active.locks && (
            <header>
              <span>{t('author.locked')}</span>
              <ConfirmAction
                disabled={locked}
                label={t('author.unlock')}
                description={t('author.unlockHint')}
                onConfirm={() => change({ ...active, locks: null })}
              />
            </header>
          )}
          <div className="author-mods" ref={layout} data-pack-editor="">
            <div data-pack-zone="selected">
              <strong>
                {t('collections.contents')} · {active.mods.length}
              </strong>
              <div className="author-scroll">
                {active.mods.map((id, i) => {
                  const name = available.get(id) ?? id
                  return (
                    <div key={id} className="author-mod" {...dragRow(id)}>
                      <Checkbox
                        aria-label={name}
                        {...check(id, chosen.has(id) || active.mods.length < 2000)}
                      />
                      <span title={id}>
                        {i + 1}. {name}
                      </span>
                      {arrows(
                        i,
                        active.mods.length,
                        (by) => change({ ...active, mods: move(active.mods, i, by) }),
                        name,
                      )}
                      <IconButton
                        icon="minus"
                        label={t('author.removeMod', { name })}
                        disabled={locked || !!active.locks}
                        onClick={() =>
                          change({ ...active, mods: active.mods.filter((m) => m !== id) })
                        }
                      />
                    </div>
                  )
                })}
              </div>
            </div>
            {!active.locks && (
              <div data-pack-zone="available">
                <SearchInput
                  label={t('author.search')}
                  value={query}
                  onChange={(value) => {
                    setQuery(value)
                    setLimit(60)
                  }}
                  disabled={locked}
                />
                <div className="author-scroll">
                  {matches.slice(0, limit).map(([id, name]) => (
                    <div
                      key={id}
                      className="author-mod"
                      {...dragRow(id, active.mods.length < 2000)}
                    >
                      <Checkbox
                        aria-label={name}
                        {...check(id, chosen.has(id) || active.mods.length < 2000)}
                      />
                      <span title={id}>{name}</span>
                      <IconButton
                        icon="plus"
                        label={t('author.addMod', { name })}
                        disabled={locked || active.mods.length >= 2000}
                        onClick={() => change({ ...active, mods: [...active.mods, id] })}
                      />
                    </div>
                  ))}
                  {!matches.length && <p>{t('author.noMods')}</p>}
                  {matches.length > limit && (
                    <Btn disabled={locked} onClick={() => setLimit(limit + 60)}>
                      {t('author.more')}
                    </Btn>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </>
  )
}
