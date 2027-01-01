import { useState } from 'react'
import { useLocale } from '../../i18n/react'
import Btn from '../../components/ui/Btn'
import Input from '../../components/ui/Input'

type Snapshot = { version: string; hash: string; time: number }
export type Versions = { source: string; history: Snapshot[] }
export type Release = {
  version: string
  size: number
  notes: string
  newer: boolean | null
  sha256: string
}
type Props = {
  versions?: Versions
  locked: boolean
  releases?: Release[]
  current: string
  run: (action: string, params: object) => void
}

export default function CollectionVersions({ versions, locked, releases, current, run }: Props) {
  const { t, locale } = useLocale()
  const source = versions?.source ?? ''
  const [draft, setDraft] = useState(source)
  const changed = draft.trim() !== source
  return (
    <div className="collection-versions">
      <details>
        <summary>
          {t('collections.versions')} · {current}
        </summary>
        <div className="collection-version-body">
          <strong>{t('collections.history')}</strong>
          <p>{t(versions?.history.length ? 'collections.historyHint' : 'collections.noHistory')}</p>
          {versions?.history.map((entry) => (
            <div key={entry.hash} className="collection-status">
              <span>
                {entry.version} · {new Date(entry.time).toLocaleString(locale)}
              </span>
              <Btn disabled={locked} onClick={() => run('history', { hash: entry.hash })}>
                {t('collections.restorePreview')}
              </Btn>
            </div>
          ))}
          <label>
            {t('collections.feed')}
            <Input
              value={draft}
              disabled={locked}
              maxLength={2048}
              placeholder="https://example.org/releases.json"
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
          <p>{t('collections.feedHint')}</p>
          <footer>
            {source && (
              <Btn disabled={locked} onClick={() => run('source', { source: '' })}>
                {t('collections.disconnect')}
              </Btn>
            )}
            <Btn
              disabled={locked || !changed || !draft.trim().startsWith('https://')}
              onClick={() => run('source', { source: draft.trim() })}
            >
              {t('collections.bind')}
            </Btn>
            <Btn
              variant="primary"
              disabled={locked || !source || changed}
              onClick={() => run('check', {})}
            >
              {t('collections.check')}
            </Btn>
          </footer>
          {releases && !changed && (
            <>
              <strong>{t('collections.available')}</strong>
              {!releases.length && <p>{t('collections.noRelease')}</p>}
              {!!releases.length && releases.every((r) => r.newer === false) && (
                <p>{t('collections.latest')}</p>
              )}
              {releases.map((r) => (
                <div className="collection-release" key={r.version}>
                  <div className="collection-status">
                    <strong>
                      {r.version} {r.newer && t('collections.newer')} ·{' '}
                      {(r.size / 1048576).toFixed(2)} MiB
                    </strong>
                    <Btn disabled={locked} onClick={() => run('check', { download: r.sha256 })}>
                      {t('collections.download')}
                    </Btn>
                  </div>
                  {r.notes && <p>{r.notes}</p>}
                  <small>SHA-256 · {r.sha256}</small>
                </div>
              ))}
            </>
          )}
        </div>
      </details>
    </div>
  )
}
