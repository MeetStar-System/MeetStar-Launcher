import IconButton from '../../components/ui/IconButton'
import { useMemo } from 'react'
import { useLocale } from '../../i18n/react'
import { useCountUp } from '../../motion'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import { coverFor } from '../../games/game-covers'
import type { LauncherApp } from '../../types'
import './LibraryView.css'

interface LibraryViewProps {
  selectedName?: string
  apps: LauncherApp[]
  /** 只列已入库的游戏，扫描进度与空态都要能回到这一步 */
  scanning: boolean
  canScan: boolean
  /** 首次拉取未结束：整页显示骨架卡片，数字与卡片入场都等数据到位再播 */
  loading: boolean
  onSelect: (name: string) => void
  onScan: () => void
}

/** 语言包里英文复数用 `单数 | 复数` 两条候选，按数量选一条 */
function countText(value: number, template: string): string {
  const choice = template.includes('|') ? template.split('|')[value === 1 ? 0 : 1].trim() : template
  return choice.replace('{count}', String(value))
}

export default function LibraryView({
  selectedName,
  apps,
  scanning,
  canScan,
  loading,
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

  const formatCount = (value: number) => countText(value, t('collection.count'))
  const countRef = useCountUp(apps.length, formatCount)
  const hasGrid = !loading && cards.length > 0

  return (
    <section className="collection" aria-busy={loading}>
      <header className="col-head">
        <h1 data-stage-layer="title" className="page-title">
          {t('collection.title')}
        </h1>
        {loading ? (
          <SkeletonGroup shapes={['text']} />
        ) : (
          <span ref={countRef} className="col-count">
            {formatCount(apps.length)}
          </span>
        )}
        <IconButton
          stageTool
          icon="refresh"
          tooltipSide="top"
          label={scanning ? t('collection.scanning') : t('collection.scan')}
          busy={scanning}
          className="col-scan"
          disabled={loading || scanning || !canScan}
          onClick={onScan}
        />
      </header>

      {loading ? (
        <SkeletonGroup shapes={Array(8).fill('card' as const)} className="skeleton-grid" />
      ) : hasGrid ? (
        <div className="col-grid">
          {cards.map((card) => (
            <button
              key={card.app.name}
              type="button"
              className="col-card"
              title={card.app.executablePath}
              data-selected-cover={card.app.name === selectedName ? '' : undefined}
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
