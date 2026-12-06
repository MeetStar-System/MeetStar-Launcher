import { useEffect, useMemo, useRef } from 'react'
import { useLocale } from '../i18n/react'
import { playStaggerEnter, useCountUp, useEnter } from '../motion'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import { SkeletonGroup } from './ui/Skeleton'
import { coverFor } from '../game-covers'
import type { LauncherApp } from '../types'
import './css/LibraryView.css'

interface LibraryViewProps {
  apps: LauncherApp[]
  /** 只列已入库的游戏，扫描进度与空态都要能回到这一步 */
  scanning: boolean
  desktop: boolean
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
  apps,
  scanning,
  desktop,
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
  const riseRef = useEnter<HTMLElement>('rise')
  const gridRef = useRef<HTMLDivElement>(null)
  const staggered = useRef(false)

  // 卡片逐张错落入场：只在数据首次到位时播一次，之后扫描增删卡片不重播整排
  useEffect(() => {
    if (loading || staggered.current) return
    const grid = gridRef.current
    if (!grid) return
    staggered.current = true
    const tweens = playStaggerEnter(grid, '.col-card', 'deal')
    return () => {
      tweens.forEach((tween) => tween.kill())
    }
  }, [loading, cards.length])

  return (
    <section ref={riseRef} className="collection">
      <header className="col-head">
        <h1 className="page-title">{t('collection.title')}</h1>
        {loading ? (
          <SkeletonGroup shapes={['text']} />
        ) : (
          <span ref={countRef} className="col-count">
            {formatCount(apps.length)}
          </span>
        )}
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

      {loading ? (
        <SkeletonGroup shapes={Array(8).fill('card' as const)} className="skeleton-grid" />
      ) : cards.length > 0 ? (
        <div ref={gridRef} className="col-grid">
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
