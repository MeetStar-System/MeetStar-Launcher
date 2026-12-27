import { useState } from 'react'
import { useLocale } from '../../i18n/react'
import type { EventAnalysis, InstalledMod } from '../../types'

/** 按模组筛选重复组时保留该组的其他来源，便于对照原文。 */
export default function EventReport({
  focus = false,
  missions = false,
  localisation = false,
  report,
  mods,
}: {
  focus?: boolean
  missions?: boolean
  localisation?: boolean
  report: EventAnalysis
  mods: Map<string, InstalledMod>
}) {
  const { t } = useLocale()
  const [filter, setFilter] = useState('')
  const name = (id: string) => mods.get(id)?.name ?? id
  const ids = new Set(report.groups.flatMap((group) => group.locations.map((loc) => loc.modId)))
  const groups = report.groups.filter(
    (group) => !filter || group.locations.some((loc) => loc.modId === filter),
  )
  return (
    <section className="mods-events">
      <div className="mods-panel-heading">
        <h3>
          {t(
            localisation
              ? 'mods.localisationTitle'
              : missions
                ? 'mods.missionTitle'
                : focus
                  ? 'mods.focusTitle'
                  : 'mods.eventTitle',
          )}
        </h3>
        {ids.size > 1 && (
          <select
            aria-label={t('mods.eventAll')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">{t('mods.eventAll')}</option>
            {[...ids].map((id) => (
              <option key={id} value={id}>
                {name(id)}
              </option>
            ))}
          </select>
        )}
      </div>
      <p>
        {t('mods.eventCounts', {
          files: report.files,
          definitions: report.definitions,
          count: groups.length,
        })}
      </p>
      {report.truncated && <p role="alert">{t('mods.eventTruncated')}</p>}
      {report.warnings.length > 0 && (
        <details>
          <summary>{t('mods.eventWarnings', { count: report.warnings.length })}</summary>
          {report.warnings.map((w, i) => (
            <p key={i}>
              {name(w.modId)} · {w.path}:{w.line} · {t(`mods.event_${w.reason}`)}
            </p>
          ))}
        </details>
      )}
      {[true, false].map((across) => {
        const matches = groups.filter((group) => group.acrossMods === across)
        if (!matches.length) return null
        return (
          <div key={String(across)}>
            <strong>
              {t(across ? 'mods.eventAcross' : 'mods.eventWithin')} · {matches.length}
            </strong>
            {matches.map((group) => {
              const lines = group.locations.map((loc) => loc.snippet.split('\n'))
              const changed = new Set<number>()
              for (const source of lines) {
                for (let n = 0; n < Math.max(source.length, lines[0].length); n++) {
                  if (source[n] !== lines[0][n]) changed.add(n)
                }
              }
              return (
                <details key={group.id}>
                  <summary>
                    <span className="mods-severity" data-level={group.severity}>
                      {t(`mods.severity.${group.severity}`)}
                    </span>{' '}
                    {group.id} · {group.locations.length} {group.mixedTypes && t('mods.eventMixed')}{' '}
                    {group.identical && t('mods.eventSame')}
                  </summary>
                  <div className="mods-comparison">
                    {group.locations.map((loc, i) => (
                      <article key={i}>
                        <strong>{name(loc.modId)}</strong> · {loc.kind}
                        <div>
                          {loc.path}:{loc.line} {loc.samePath && t('mods.eventPath')}{' '}
                          {loc.replaced && t('mods.eventReplace')}
                        </div>
                        <pre>
                          {lines[i].map((line, n) => {
                            const different = changed.has(n)
                            return (
                              <span key={n}>
                                {different ? <mark>{line}</mark> : line}
                                {'\n'}
                              </span>
                            )
                          })}
                        </pre>
                      </article>
                    ))}
                  </div>
                </details>
              )
            })}
          </div>
        )
      })}
    </section>
  )
}
