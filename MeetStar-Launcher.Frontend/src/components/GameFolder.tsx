import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../i18n/react'
import { coverFor } from '../game-covers'
import type { LauncherApp } from '../types'
import { playExit, playStaggerEnter, prefersReducedMotion } from '../motion'
import { playJelly, resizeJellyAmplitude } from '../resize-jelly'
import './css/GameFolder.css'

interface GameFolderProps {
  apps: LauncherApp[]
  selectedName?: string | null
  onSelect: (name: string) => void
  onMore: () => void
}

/**
 * 首页左下角的游戏夹：没有外壳，就是左下角一叠牌。
 * 当前选中的游戏排在最后一张，合着时露出的就是它的封面；
 * 鼠标移上来搧成扇形（最多 8 张，指针指着哪张就把它抽出来，点它进游戏），
 * 点牌堆左边那张空白卡把这摞牌摊成横排，横排上点哪张进哪个游戏。
 *
 * 三段状态（closed/pile/row）是三種排布：叠着、扇形、横排，
 * 卡片位置与层叠都不同；用一个 open 标志再派生子状态会让渲染里到处判断。
 */
const MAX_CARDS = 8

type Stage = 'closed' | 'pile' | 'row'

export default function GameFolder({ apps, selectedName, onSelect, onMore }: GameFolderProps) {
  const { t } = useLocale()
  const [stage, setStage] = useState<Stage>('closed')
  /** 抽出哪一张由指针的横坐标算，不靠 :hover（绝对定位 + 旋转，浏览器 :hover 会来回抽搐） */
  const [hovered, setHovered] = useState<number | 'blank' | null>(null)

  const rootRef = useRef<HTMLDivElement>(null)
  const pileRef = useRef<HTMLDivElement>(null)
  const trayRef = useRef<HTMLDivElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  /**
   * 牌堆最后一张画在最上层，所以把当前选中的游戏放到最后，
   * 合着时露出的就是这款游戏的封面；切换游戏后不用重新组织整个列表。
   */
  const orderedApps = useMemo(() => {
    const current = selectedName ? apps.find((app) => app.name === selectedName) : undefined
    if (!current) return apps.slice(0, MAX_CARDS)
    const others = apps.filter((app) => app !== current)
    return [...others.slice(0, MAX_CARDS - 1), current]
  }, [apps, selectedName])

  const cards = useMemo(
    () =>
      orderedApps.map((app, index) => ({
        app,
        index,
        cover: coverFor(app.name),
        initial: app.name.trim().charAt(0).toUpperCase() || '?',
      })),
    [orderedApps],
  )

  const rest = Math.max(0, apps.length - MAX_CARDS)

  function cancelClose() {
    if (closeTimer.current !== undefined) {
      clearTimeout(closeTimer.current)
      closeTimer.current = undefined
    }
  }

  /** 牌堆后面那张空白卡：点它把这摞牌摊成横排。收起走空白 / Esc / 移开鼠标 */
  function spread() {
    cancelClose()
    setHovered(null)
    setStage('row')
    // 焦点跟到横排第一张；空白卡马上要被收走，不接住的话键盘用户按完回车焦点掉回页面开头
    window.requestAnimationFrame(() => {
      trayRef.current?.querySelector<HTMLElement>('.gf-card')?.focus()
    })
  }

  /**
   * 收牌：整排下沉淡出（比整块直接消失更接近塞回牌堆），播完才真正切回 closed。
   * closing 期间横排仍挂载，pointer-events 关掉防误点。
   */
  const [closing, setClosing] = useState(false)

  /**
   * 收起。横排要播出场再卸载，牌堆/合着态直接切。
   * stage 必须是当前值：全局事件（Esc / 点空白）只绑定一次，
   * 闭包里读到的是首帧 stage，所以这里经 stageRef 取实时值。
   */
  const stageRef = useRef(stage)
  stageRef.current = stage

  function close() {
    cancelClose()
    setHovered(null)
    if (stageRef.current !== 'row') {
      setStage('closed')
      return
    }
    if (closing) return
    const tray = trayRef.current
    if (!tray) {
      setStage('closed')
      return
    }
    setClosing(true)
    playExit(tray, 'rise', {
      onDone: () => {
        setClosing(false)
        setStage('closed')
      },
    })
  }

  /** 移开鼠标后延时收起：牌堆靠左，指针只是路过就立刻合上会让人抓不住 */
  const CLOSE_DELAY = 200

  function indexAt(clientX: number): number | null {
    const buttons = pileRef.current?.querySelectorAll<HTMLElement>('.gf-pile-card')
    if (!buttons?.length) return null
    let best = 0
    let bestDistance = Number.POSITIVE_INFINITY
    buttons.forEach((el, index) => {
      const rect = el.getBoundingClientRect()
      const distance = Math.abs(clientX - (rect.left + rect.width / 2))
      if (distance < bestDistance) {
        bestDistance = distance
        best = index
      }
    })
    return best
  }

  function open() {
    cancelClose()
    setHovered(null)
    setStage((current) => (current === 'closed' ? 'pile' : current))
  }

  function onPick(name: string) {
    close()
    onSelect(name)
  }

  function onMoreClick() {
    close()
    onMore()
  }

  useEffect(() => {
    /** 点空白处收起：pointerdown 就收，不等 click，免得拖动选择文字时被误判成点击 */
    function onOutside(event: Event) {
      const root = rootRef.current
      if (root && event.target instanceof Node && root.contains(event.target)) return
      close()
    }

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') close()
    }

    document.addEventListener('pointerdown', onOutside, true)
    window.addEventListener('keydown', onKey)
    return () => {
      cancelClose()
      document.removeEventListener('pointerdown', onOutside, true)
      window.removeEventListener('keydown', onKey)
    }
    // close 读 stage/closing 派生行为，事件只挂一次；空依赖是有意的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 横排挂载：逐张发牌，节奏与库网格共用 motion.ts 的错落原语
  useEffect(() => {
    if (stage !== 'row' || closing) return
    const tray = trayRef.current
    if (!tray) return
    const tweens = playStaggerEnter(tray, '.gf-card', 'deal')
    if (prefersReducedMotion()) return
    // 摊开是从牌堆拉出一整排：给横排本体补一次轻微果冻。宽度用实际牌数换算，
    // 幅度只取主轴，两个维度里没有尺寸变化，所以给高度一个正常基数即可。
    const width = tray.clientWidth || 600
    const amplitude = resizeJellyAmplitude(24, 0, width, width * 0.6)
    const jelly = amplitude ? playJelly(tray, amplitude) : null
    return () => {
      tweens.forEach((tween) => tween.kill())
      jelly?.kill()
    }
  }, [stage, closing])

  return (
    <div
      ref={rootRef}
      className="gf"
      onMouseEnter={() => open()}
      onMouseLeave={() => {
        cancelClose()
        // 只对悬停搊开的扇形生效：横排是点击出来的，指针一横就收走等于白点一下；
        // 横排靠点空白、Esc 或选中一张牌来收
        if (stage === 'row') return
        closeTimer.current = setTimeout(close, CLOSE_DELAY)
      }}
      onFocus={() => open()}
      onBlur={(event) => {
        // 焦点移到组件外才收；焦点掉到 null（浏览器收走）在横排时不当成收起信号
        const to = event.relatedTarget
        if (rootRef.current && to instanceof Node && rootRef.current.contains(to)) return
        if (!to && stage === 'row') return
        close()
      }}
    >
      {/* 摊开：从牌堆往右发牌，逐张递进（GSAP 逐卡 stagger，见下方 effect） */}
      {stage === 'row' && (
        <div
          ref={trayRef}
          className={`gf-tray${closing ? ' is-closing' : ''}`}
          aria-label={t('home.folder.label')}
        >          {cards.map((card) => (
            <button
              key={card.app.name}
              type="button"
              className="gf-card"
              style={{ '--i': card.index } as React.CSSProperties}
              title={card.app.name}
              onClick={() => onPick(card.app.name)}
            >
              <span className="gf-art">
                {card.cover ? (
                  <img src={card.cover} alt={card.app.name} loading="lazy" />
                ) : (
                  <span className="gf-initial">{card.initial}</span>
                )}
                <span className="gf-name">{card.app.name}</span>
              </span>
            </button>
          ))}

          {rest > 0 && (
            <button
              type="button"
              className="gf-card gf-card-more"
              style={{ '--i': cards.length } as React.CSSProperties}
              title={t('home.folder.more')}
              onClick={onMoreClick}
            >
              <span className="gf-art gf-more-art">
                <span className="gf-more-num">+{rest}</span>
                <span className="gf-more-label">{t('home.folder.more')}</span>
              </span>
            </button>
          )}
        </div>
      )}

      {/* 牌堆：合着是一叠牌，悬停搊成扇形；指针指着哪张就把它抽出来，点它进游戏 */}
      {stage !== 'row' && (
        <div
          ref={pileRef}
          className={`gf-pile${stage === 'pile' ? ' is-open' : ''}`}
          role="group"
          aria-label={t('home.folder.label')}
          onPointerMove={(event) => {
            // 指针压在空白卡上就选中它：按最近中心算会顶出最左边那张牌，看着像错觉
            const target = event.target as Element
            if (target.closest('.gf-blank')) {
              setHovered('blank')
              return
            }
            setHovered(indexAt(event.clientX))
          }}
          onPointerLeave={() => setHovered(null)}
          onClick={(event) => {
            // 牌设了 pointer-events: none，鼠标点不到那 8 个按钮，落点由这里换算；
            // 键盘仍然走按钮自己的 click
            const index = indexAt(event.clientX)
            if (index === null) return
            const card = cards[index]
            if (card) onPick(card.app.name)
          }}
        >
          {/* 排在最后面的空白卡：点它把这摞牌搊成横排 */}
          <button
            type="button"
            className={`gf-blank${hovered === 'blank' ? ' is-out' : ''}`}
            aria-label={t('home.folder.fan')}
            onClick={(event) => {
              event.stopPropagation()
              spread()
            }}
          >
            <span className="gf-blank-face" />
          </button>
          {cards.map((card) => (
            <button
              key={card.app.name}
              type="button"
              className={`gf-pile-card${hovered === card.index ? ' is-out' : ''}`}
              style={{ '--n': card.index } as React.CSSProperties}
              aria-label={card.app.name}
              onClick={(event) => {
                event.stopPropagation()
                onPick(card.app.name)
              }}
              onFocus={() => setHovered(card.index)}
            >
              <span className="gf-pile-face">
                {card.cover ? (
                  <img src={card.cover} alt={card.app.name} loading="lazy" />
                ) : (
                  <span className="gf-initial">{card.initial}</span>
                )}
                <span className="gf-name">{card.app.name}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
