import IconButton from '../../components/ui/IconButton'
import { Fragment, useEffect, useMemo, useRef } from 'react'
import { useLocale } from '../../i18n/react'
import { playCardBusy, playStaggerEnter, useCountUp } from '../../motion'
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
  /** 正在运行的游戏名列表，用于卡内浮现条的状态文案 */
  running: string[]
  /** 正在启动的游戏名；启动中的卡片浮现条显示启动中文案 */
  launching: string | null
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
  running,
  launching,
  onSelect,
  onScan,
}: LibraryViewProps) {
  const { t } = useLocale()

  // 封面在渲染期成行，这里一次算好：模板里反复调用 coverFor 每次都会走一遍 slug 正则。
  const cards = useMemo(() => {
    const groups = new Map<string, LauncherApp[]>()
    for (const app of apps) {
      const id = app.gameId ?? app.name
      const group = groups.get(id)
      if (group) group.push(app)
      else groups.set(id, [app])
    }
    return Array.from(groups.values()).flatMap((group) => {
      const cover = group.map((a) => coverFor(a.name)).find(Boolean)
      return group.map((app, index) => ({
        app,
        cover: coverFor(app.name) ?? cover,
        initial: app.name.trim().charAt(0).toUpperCase() || '?',
        heading: group.length > 1 && index === 0 ? group[0].name : null,
        grouped: group.length > 1,
      }))
    })
  }, [apps])

  const formatCount = (value: number) => countText(value, t('collection.count'))
  const countRef = useCountUp(apps.length, formatCount)
  const hasGrid = !loading && cards.length > 0
  const gridRef = useRef<HTMLDivElement>(null)
  const artRefs = useRef(new Map<string, HTMLElement | null>())

  // 网格数据到位后逐卡浮现；reduced-motion 下 playStaggerEnter 自行短路，返回空数组。
  useEffect(() => {
    if (!hasGrid || !gridRef.current) return
    const tweens = playStaggerEnter(gridRef.current, '.col-card', 'soft-reveal', 12)
    return () => tweens.forEach((tween) => tween.kill())
  }, [hasGrid])

  // 启动中的卡片压暗缩小，恢复时回正；busy 只在真值翻转时补间。
  const busyName = launching
  useEffect(() => {
    if (!busyName) return
    const el = artRefs.current.get(busyName)
    if (el) playCardBusy(el, true)
    return () => {
      if (el) playCardBusy(el, false)
    }
  }, [busyName])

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
        <div className="col-grid" ref={gridRef}>
          {cards.map((card, index) => (
            <Fragment key={card.app.instanceId ?? card.app.name}>
              {card.heading && <h2 className="col-group">{card.heading}</h2>}
              <button
                style={
                  !card.grouped && cards[index - 1]?.grouped ? { gridColumnStart: 1 } : undefined
                }
                type="button"
                className="col-card"
                title={card.app.executablePath}
                data-selected-cover={card.app.name === selectedName ? '' : undefined}
                onClick={() => onSelect(card.app.name)}
              >
                <span
                  className="col-art"
                  ref={(el) => {
                    artRefs.current.set(card.app.name, el)
                  }}
                >
                  {card.cover ? (
                    <img src={card.cover} alt={card.app.name} loading="lazy" />
                  ) : (
                    <span className="col-fallback">{card.initial}</span>
                  )}
                  <span className="col-launch">
                    {launching === card.app.name
                      ? t('home.launching')
                      : running.includes(card.app.name)
                        ? t('home.running')
                        : t('home.launchNamed', { name: card.app.name })}
                  </span>
                </span>
                <span className="col-name">{card.app.name}</span>
              </button>
            </Fragment>
          ))}
        </div>
      ) : (
        <p className="col-empty">{t('collection.empty')}</p>
      )}
    </section>
  )
}
