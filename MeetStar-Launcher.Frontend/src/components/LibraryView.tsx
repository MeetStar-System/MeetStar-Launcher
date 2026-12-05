import { useMemo } from 'react'
import { useLocale } from '../i18n/react'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import { coverFor } from '../game-covers'
import type { LauncherApp } from '../types'
import './css/LibraryView.css'

interface LibraryViewProps {
  apps: LauncherApp[]
  /** 只列已入库的游戏，扫描进度与空态都要能回到这一步 */
  scanning: boolean
  desktop: boolean
  onSelect: (name: string) => void
  onScan: () => void
}

export default function LibraryView({
  apps,
  scanning,
  desktop,
  onSelect,
  onScan,
}: LibraryViewProps) {
  const { t } = useLocale()

  // 封面在渲染期成行，这里一次算好：模板里反复调用 coverFor 每次都会走一遍 slug 正则。
  const cards = useMemo(
    () =>
      apps.map((app) => ({
        app,
        cover: coverFor(app.name),
        initial: app.name.trim().charAt(0).toUpperCase() || '?',
      })),
    [apps],
  )

  const countText = t('collection.count').replace('{count}', String(apps.length))

  return (
    <section className="collection rise">
      <header className="col-head">
        <h1 className="page-title">{t('collection.title')}</h1>
        <span className="col-count">{countText}</span>
        <Btn
          className="col-scan"
          disabled={scanning || !desktop}
          onClick={onScan}
          aria-busy={scanning}
        >
          <Icon
            name={scanning ? 'radar-2' : 'refresh'}
            size={13}
            className={scanning ? 'icon-spin' : undefined}
          />
          {scanning ? t('collection.scanning') : t('collection.scan')}
        </Btn>
      </header>

      {cards.length > 0 ? (
        <div className="col-grid">
          {cards.map((card) => (
            <button
              key={card.app.name}
              type="button"
              className="col-card"
              title={card.app.executablePath}
              onClick={() => onSelect(card.app.name)}
            >
              <span className="col-art">
                {card.cover ? (
                  <img src={card.cover} alt={card.app.name} loading="lazy" />
                ) : (
                  <span className="col-fallback">{card.initial}</span>
                )}
              </span>
              <span className="col-name">{card.app.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="col-empty">{t('collection.empty')}</p>
      )}
    </section>
  )
}
