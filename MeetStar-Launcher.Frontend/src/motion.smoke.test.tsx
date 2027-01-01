import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, StrictMode, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// jsdom 不实现 matchMedia；prefersReducedMotion 的 try/catch 会按 false 处理，
// 这里补一个显式实现，避免把「环境不支持」误当成降级路径来验证。
vi.stubGlobal('matchMedia', () => ({ matches: false }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
import gsap from 'gsap'
import LaunchButton from './pages/home/LaunchButton'
import { LocaleProvider } from './i18n/react'
import { SkeletonGroup } from './components/ui/Skeleton'
import {
  easeOf,
  playEnter,
  playExit,
  playSkeletonPulse,
  playStaggerEnter,
  useNewsTurn,
  previewMotionSpeed,
  motionSpeed,
  useLayoutMotion,
  useBackdropLayers,
  useGameActions,
  useTaglineChars,
  useTitleChars,
  showFloatingLayer,
  trackScrollEdges,
  useForceMountPresence,
  useViewPresence,
  useGameTabMotion,
} from './motion'

/** 真 GSAP + 真 React 渲染的冒烟：其余用例都把 GSAP mock 掉了，
 *  这里验证 CustomEase 注册、无限 repeat 补间与视图 presence 在真实运行时不抛错。
 *  React 的 act 需要 IS_REACT_ACT_ENVIRONMENT 标记，否则每次渲染打一条 stderr。 */
function Probe({ target = 'a' }: { target?: 'a' | 'b' | 'c' }) {
  const [displayed, leaving, stageRef] = useViewPresence(target)
  return (
    <div ref={stageRef} data-leaving={String(leaving)}>
      {displayed}
    </div>
  )
}

function HomeTextProbe({ text, onTitleDone }: { text: string; onTitleDone?: () => void }) {
  const titleRef = useTitleChars(text, onTitleDone)
  const taglineRef = useTaglineChars(text)
  return (
    <>
      <h1 ref={titleRef}>
        <span data-char>{text}</span>
      </h1>
      <p ref={taglineRef}>
        <span data-char>{text}</span>
      </p>
    </>
  )
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(node: React.ReactNode): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(node))
  return host
}

describe('动效运行时冒烟', () => {
  it('最近游玩反向展开时按钮和列表沿用同一进度，结束后清除临时样式', () => {
    const origin = document.createElement('button')
    const list = document.createElement('div')
    list.className = 'recent-popup'
    Object.defineProperty(list, 'offsetHeight', { value: 200 })
    const enter = playEnter(list, { origin }).progress(0.3)
    const height = parseFloat(list.style.height)
    expect(height).toBeGreaterThan(0)
    expect(height).toBeLessThan(200)
    expect(Number(origin.style.getPropertyValue('--recent-turn'))).toBeCloseTo(1 - height / 100)
    enter.kill()
    const exit = playExit(list, { origin })
    expect(parseFloat(list.style.height)).toBeCloseTo(height)
    exit.progress(0.25).kill()
    const partial = list.style.height
    const replay = playEnter(list, { origin })
    expect(list.style.height).toBe(partial)
    replay.progress(1)
    expect(list.style.height).toBe('')
    expect(list.dataset.morphing).toBeUndefined()
    expect(origin.style.getPropertyValue('--recent-turn')).toBe('')
  })
  it('连续反向切页保留当前帧，完成时回收透明度和位移', () => {
    function Tab({ index }: { index: number }) {
      const ref = useGameTabMotion(index)
      return <div ref={ref}>{index}</div>
    }
    const node = mount(<Tab index={0} />).firstElementChild as HTMLElement
    act(() => root!.render(<Tab index={1} />))
    gsap.getTweensOf(node)[0].progress(0.4)
    const opacity = node.style.opacity
    const position = node.style.transform
    expect(Number(opacity)).toBeGreaterThan(0)
    act(() => root!.render(<Tab index={0} />))
    expect(node.style.opacity).toBe(opacity)
    expect(node.style.transform).toBe(position)
    gsap.getTweensOf(node)[0].progress(1)
    expect(node.style.opacity).toBe('')
    expect(node.style.transform).toBe('')
  })
  afterEach(() => {
    act(() => root?.unmount())
    host?.remove()
    root = null
    host = null
    gsap.globalTimeline.clear()
  })

  it('菜单卸载后只保留不可交互副本，重开时清掉旧副本', async () => {
    const menu = document.createElement('div')
    menu.className = 'menu'
    menu.innerHTML = '<button id="test-choice" role="menuitem" tabindex="0">测试</button>'
    menu.getBoundingClientRect = () => new DOMRect(45, 20, 180, 80)
    document.body.append(menu)
    const close = showFloatingLayer(menu, 'menu')
    gsap.getTweensOf(menu).forEach((tween) => tween.progress(1))
    close()
    menu.remove()
    await Promise.resolve()
    const copy = document.querySelector<HTMLElement>('.floating-exit')!
    expect(copy.inert).toBe(true)
    expect(copy.querySelector('[id],[tabindex],[role]')).toBeNull()
    document.body.append(menu)
    const cleanup = showFloatingLayer(menu, 'menu')
    expect(copy.isConnected).toBe(false)
    menu.remove()
    cleanup()
  })

  it('滚动到边缘后只提示另一侧，卸载后清除标记', () => {
    const root = document.createElement('div')
    const list = document.createElement('div')
    list.className = 'recent-list'
    Object.defineProperties(list, { scrollHeight: { value: 500 }, clientHeight: { value: 200 } })
    root.append(list)
    const stop = trackScrollEdges(root)
    for (const [top, edges] of [
      [0, 'bottom'],
      [50, 'both'],
      [300, 'top'],
    ] as const) {
      list.scrollTop = top
      list.dispatchEvent(new Event('scroll'))
      expect(list.dataset.scrollEdges).toBe(edges)
    }
    stop()
    expect(list.dataset.scrollEdges).toBeUndefined()
  })

  it('启动失败后同一按钮可重试，忙碌和运行中优先于失败', () => {
    const launch = vi.fn()
    const button = (busy: boolean, running: boolean, failed: boolean) => (
      <LocaleProvider>
        <LaunchButton
          label="Game"
          busy={busy}
          running={running}
          failed={failed}
          disabled={busy || running}
          onLaunch={launch}
        >
          启动
        </LaunchButton>
      </LocaleProvider>
    )
    const host = mount(button(false, false, false))
    const action = host.querySelector('button')!
    for (const [busy, running, failed, state] of [
      [true, false, true, 'busy'],
      [false, false, true, 'failed'],
      [true, true, false, 'busy'],
      [false, true, true, 'running'],
    ] as const) {
      act(() => root!.render(button(busy, running, failed)))
      expect(host.querySelector('button')).toBe(action)
      expect(action.dataset.launchState).toBe(state)
      action.click()
    }
    expect(launch).toHaveBeenCalledOnce()
  })

  it('弹窗在退场中重开时从当前透明度接续，旧的隐藏回调失效', () => {
    function Panel({ open }: { open: boolean }) {
      const [hidden, attach] = useForceMountPresence(open, 'dialog')
      return <div ref={attach} hidden={hidden} />
    }
    const panel = mount(<Panel open />).firstElementChild as HTMLElement
    gsap.getTweensOf(panel).forEach((tween) => tween.progress(1))
    act(() => root!.render(<Panel open={false} />))
    gsap.getTweensOf(panel).forEach((tween) => tween.pause().progress(0.45))
    const opacity = Number(panel.style.opacity)
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThan(1)
    act(() => root!.render(<Panel open />))
    expect(Number(panel.style.opacity)).toBeCloseTo(opacity)
    gsap.getTweensOf(panel).forEach((tween) => tween.progress(1))
    expect(panel.hidden).toBe(false)
    expect(panel.style.transform).toBe('')
  })

  it('新闻摘要快速反向时只保留一个标题，离开页面后清理副本', () => {
    function News() {
      const [expanded, setExpanded] = useState(false)
      const { cardRef, toggle } = useNewsTurn(expanded, 0)
      return (
        <section ref={cardRef}>
          <div className="news-headline">
            <div>
              <span style={{ fontSize: 14 }}>标题</span>
            </div>
          </div>
          <div className="news-stage">
            <div>
              <button className="news-line" onClick={() => toggle(() => setExpanded(!expanded))}>
                <span className="news-details">
                  <span style={{ fontSize: 16 }}>标题</span>
                </span>
              </button>
            </div>
          </div>
        </section>
      )
    }
    const panel = mount(<News />)
    const source = panel.querySelector<HTMLElement>('.news-headline span')!
    const target = panel.querySelector<HTMLElement>('.news-details span')!
    for (const el of [source, target]) {
      Object.defineProperty(el, 'offsetWidth', { value: 100 })
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 100, 22))
    }
    const click = () => act(() => panel.querySelector('button')!.click())
    click()
    const first = document.querySelector<HTMLElement>('.moving-title')!
    expect(first.getAttribute('aria-hidden')).toBe('true')
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 32, 100, 22))
    click()
    expect(first.isConnected).toBe(false)
    expect(document.querySelectorAll('.moving-title')).toHaveLength(1)
    act(() => root!.render(null))
    gsap.globalTimeline.getChildren().forEach((tween) => tween.progress(0.6))
    expect(document.querySelector('.moving-title')).toBeNull()
    expect([source.style.opacity, target.style.opacity]).toEqual(['', ''])
  })

  it('骨架交接不保留忙碌语义，补间完成后回收副本', async () => {
    function Panel({ loading }: { loading: boolean }) {
      return (
        <section>
          {loading ? <SkeletonGroup handoff shapes={2} /> : <article>内容</article>}
        </section>
      )
    }
    const panel = mount(<Panel loading />)
    Object.defineProperty(panel.querySelector('.skeleton-group'), 'offsetWidth', { value: 220 })
    await act(async () => {
      root!.render(<Panel loading={false} />)
    })
    const outgoing = panel.querySelector<HTMLElement>('.skeleton-exit')!
    expect(outgoing.inert).toBe(true)
    expect(outgoing.hasAttribute('aria-busy')).toBe(false)
    const article = panel.querySelector('article')!
    expect(gsap.getTweensOf(article).length).toBe(1)
    gsap.getTweensOf([outgoing, article]).forEach((tween) => tween.progress(1))
    expect(panel.querySelector('.skeleton-exit')).toBeNull()
    expect(article.style.opacity).toBe('')
  })

  it('预览倍速不写入偏好，动画关闭时骨架直接替换', async () => {
    const saved = localStorage.getItem('msl.motion-speed')
    const speed = motionSpeed()
    try {
      previewMotionSpeed('0')
      expect(localStorage.getItem('msl.motion-speed')).toBe(saved)
      const panel = mount(
        <section>
          <SkeletonGroup handoff shapes={2} />
        </section>,
      )
      Object.defineProperty(panel.querySelector('.skeleton-group'), 'offsetWidth', { value: 220 })
      await act(async () => {
        root!.render(
          <section>
            <article>内容</article>
          </section>,
        )
      })
      expect(panel.querySelector('.skeleton-exit')).toBeNull()
      expect(panel.querySelector('article')!.style.opacity).toBe('')
    } finally {
      previewMotionSpeed(speed)
    }
  })

  it('卡片换组仅补位，移除后副本不可交互，同键回归时立即回收', async () => {
    const previous = window.ResizeObserver
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    function List({ group }: { group: string }) {
      const ref = useLayoutMotion(true, '[data-layout-key]', Infinity, true)
      return (
        <div ref={ref}>
          {group && (
            <div key={group}>
              <button id="task" data-layout-key="job">
                任务
              </button>
            </div>
          )}
        </div>
      )
    }
    try {
      const container = mount(<List group="active" />)
      const change = async (group: string) => {
        await act(async () => {
          root!.render(<List group={group} />)
        })
      }
      await change('finished')
      expect(container.querySelector('.item-exit')).toBeNull()
      await change('')
      const layer = container.querySelector<HTMLElement>('.item-exit')
      expect(layer?.inert).toBe(true)
      expect(layer?.querySelector('[id], [data-layout-key]')).toBeNull()
      await change('active')
      expect(container.querySelector('.item-exit')).toBeNull()
      expect(container.querySelectorAll('#task')).toHaveLength(1)
      await change('')
      const exit = container.querySelector('.item-exit')!
      gsap.getTweensOf(exit).forEach((tween) => tween.progress(1))
      expect(container.querySelector('.item-exit')).toBeNull()
    } finally {
      window.ResizeObserver = previous
    }
  })

  it('背景交叉淡入时保留旧图，连切完成后只留最后一张', () => {
    function Backdrop({ url }: { url: string }) {
      const ref = useBackdropLayers(url, 0)
      return <div ref={ref} />
    }
    const stack = mount(<Backdrop url="first.jpg" />).firstElementChild!
    const latest = () => gsap.getTweensOf(stack.lastElementChild!)[0]
    latest().progress(1)
    act(() => root!.render(<Backdrop url="second.jpg" />))
    latest().progress(0.25)
    const opacity = Number((stack.lastElementChild as HTMLElement).style.opacity)
    expect(opacity).toBeGreaterThan(0)
    expect(opacity).toBeLessThan(1)
    expect(stack.children).toHaveLength(2)
    act(() => root!.render(<Backdrop url="third.jpg" />))
    expect(Number((stack.children[1] as HTMLElement).style.opacity)).toBe(opacity)
    latest().progress(1)
    expect(stack.children).toHaveLength(1)
    const layer = stack.firstElementChild!
    expect(layer.className).toBe('backdrop-game-layer')
    expect(
      layer.querySelector<HTMLElement>('.backdrop-wallpaper')?.style.backgroundImage,
    ).toContain('third.jpg')
  })

  it('资讯和启动栏同步入场，栏内按钮依次淡入', () => {
    function Actions() {
      const ref = useGameActions('Stellaris', false)
      const { cardRef } = useNewsTurn(false, 0, true)
      return (
        <>
          <div ref={ref} className="home-mods-actions">
            <button className="btn" />
            <button className="btn" />
          </div>
          <section ref={cardRef} />
        </>
      )
    }
    const group = mount(<Actions />)
    const bar = group.querySelector<HTMLElement>('.home-mods-actions')!
    const targets = [bar, group.querySelector('section')!]
    const buttons = Array.from(bar.querySelectorAll('button'))
    const fades = buttons.map((button) => gsap.getTweensOf(button)[0])
    expect(fades[1].delay()).toBeGreaterThan(fades[0].delay())
    fades.forEach((fade, index) => {
      fade.progress(0.5)
      expect(Number(buttons[index].style.opacity)).toBeGreaterThan(0)
      expect(Number(buttons[index].style.opacity)).toBeLessThan(1)
      expect(buttons[index].style.transform).toBe('')
      fade.progress(1)
      expect(buttons[index].style.opacity).toBe('')
    })
    const [launch, news] = targets.map((target) => gsap.getTweensOf(target)[0])
    expect(news.duration()).toBe(launch.duration())
    for (const progress of [0, 0.35, 0.8, 1]) {
      launch.progress(progress)
      news.progress(progress)
      expect(targets[1].style.transform).toBe(targets[0].style.transform)
      expect(targets[1].style.opacity).toBe(targets[0].style.opacity)
    }
  })

  it('材质玻璃移出预览后保留模糊，打断或完成时恢复原卡片', () => {
    const panel = mount(
      <div className="settings-panel">
        <div className="set-group">
          <span style={{ backdropFilter: 'blur(9px)' }} />
        </div>
        <div className="set-group" />
      </div>,
    ).querySelector('.settings-panel')!
    panel.children[0].getBoundingClientRect = () => new DOMRect(100, 80, 600, 180)
    panel.children[1].getBoundingClientRect = () => new DOMRect(100, 280, 600, 280)
    const pane = panel.querySelector('span')!
    pane.getBoundingClientRect = () => new DOMRect(300, 120, 80, 48)
    const first = playEnter(pane, 'materialSheet')
    first.progress(0.12)
    const lift = panel.querySelector<HTMLElement>('.material-lift')!
    const front = lift.querySelector<HTMLElement>('.material-sheet')!
    expect(parseFloat(front.style.left)).toBeLessThan(300)
    expect(parseFloat(front.style.top)).toBeLessThan(120)
    expect(lift.style.opacity).not.toBe('0')
    first.progress(0.4)
    expect(lift.style.opacity).toBe('0')
    const sheet = document.querySelector<HTMLElement>('.material-sheet')!
    expect(panel.querySelectorAll('.set-group > .material-clip:not(.material-lift)')).toHaveLength(
      2,
    )
    expect(sheet.style.backdropFilter).toBe('blur(9px)')
    expect(parseFloat(sheet.style.width)).toBeGreaterThan(80)
    expect(pane.style.visibility).toBe('hidden')
    first.kill()
    expect(sheet.isConnected).toBe(false)
    expect(lift.isConnected).toBe(false)
    expect(pane.style.visibility).toBe('')
    pane.getBoundingClientRect = () => new DOMRect(600, 120, 80, 48)
    const returning = playEnter(pane, 'materialSheet')
    returning.progress(0.12)
    const edge = panel.querySelector<HTMLElement>('.material-lift .material-sheet')!
    expect(parseFloat(edge.style.left)).toBeLessThan(600)
    expect(parseFloat(edge.style.left) + parseFloat(edge.style.width)).toBeLessThan(700)
    returning.progress(0.75)
    expect(pane.style.visibility).toBe('')
    const offset = parseFloat(pane.style.transform.slice('translate('.length))
    expect(offset).toBeGreaterThan(0)
    expect(offset).toBeLessThan(100)
    expect(pane.style.transform).toBe(`translate(${offset}%, ${offset}%)`)
    returning.kill()
    expect(pane.style.transform).toBe('')
    playEnter(pane, 'materialSheet').progress(1)
    expect(pane.style.transform).toBe('')
    expect(document.querySelector('.material-sheet')).toBeNull()
    expect(pane.style.visibility).toBe('')
  })

  it('强调色弹窗展开完成后解除骨架，中途关闭时从当前尺寸收回', () => {
    const origin = document.createElement('button')
    const card = document.createElement('div')
    const body = document.createElement('div')
    body.className = 'dialog-body'
    card.append(body)
    origin.getBoundingClientRect = () => new DOMRect(400, 300, 80, 30)
    card.getBoundingClientRect = () => new DOMRect(100, 100, 320, 300)

    const enter = playEnter(card, { origin })
    expect(body.inert).toBe(true)
    expect(card.hasAttribute('data-morphing')).toBe(true)
    const start = card.style.transform
    expect(start).toContain('translate(180px, 65px)')
    enter.progress(0.4)
    const midway = card.style.transform
    expect(midway).not.toBe(start)
    enter.kill()
    const done = vi.fn()
    const exit = playExit(card, { origin }, { onDone: done })
    expect(card.style.transform).toBe(midway)
    exit.progress(1)
    expect(card.style.transform).toBe(start)
    expect(done).toHaveBeenCalledOnce()

    playEnter(card, { origin }).progress(1)
    expect(body.inert).toBe(false)
    expect(card.hasAttribute('data-morphing')).toBe(false)
    expect(card.style.transform).toBe('')
    expect(card.style.borderRadius).toBe('')
  })

  it.each([1, -1])('收起资讯按方向 %i 翻牌并在滑动结束后移除旧标题', (direction) => {
    function NewsProbe() {
      const { cardRef, previous, begin } = useNewsTurn(false, 0)
      return (
        <section ref={cardRef} className="steam-news" onClick={() => begin('old', direction)}>
          <div className="news-cover">
            <div data-news-motion="cover" />
          </div>
          <div className="news-headline">
            {previous && (
              <span data-news-motion="page" inert>
                {previous}
              </span>
            )}
            <span data-news-motion="page">new</span>
          </div>
        </section>
      )
    }
    const card = mount(<NewsProbe />).querySelector('section')!
    act(() => card.click())
    const [old, current] = card.querySelectorAll('span')
    const cover = card.querySelector('.news-cover > div')!
    const tweens = gsap.getTweensOf([old, current, cover])
    expect(tweens).toHaveLength(3)
    tweens.forEach((tween) => tween.pause().progress(0.4))
    expect(Number(gsap.getProperty(current, 'xPercent')) * direction).toBeGreaterThan(0)
    expect(Number(gsap.getProperty(old, 'xPercent')) * direction).toBeLessThan(0)
    expect(Number(gsap.getProperty(cover, 'rotation')) * direction).toBeGreaterThan(0)
    act(() => {
      tweens.forEach((tween) => tween.progress(1))
    })
    expect(card.textContent).toBe('new')
    expect(current.style.transform).toBe('')
  })

  it('真 GSAP 下注册具名 CustomEase 并能解析', () => {
    const name = easeOf('--ease-out')
    expect(typeof gsap.parseEase(name)).toBe('function')
  })

  it('菜单从触发边逐渐展开，原点保持不动且尺寸不越过终点', () => {
    const el = mount(<div style={{ transformOrigin: 'left bottom' }} />)
    const tween = playEnter(el, 'menu').pause()
    const origin = el.style.transformOrigin
    const scale = (axis: 'scaleX' | 'scaleY') => Number(gsap.getProperty(el, axis))
    let x = scale('scaleX')
    let y = scale('scaleY')
    expect(x).toBeLessThan(1)
    expect(y).toBeLessThan(x)
    for (let step = 1; step <= 20; step++) {
      tween.progress(step / 20)
      expect(scale('scaleX')).toBeGreaterThanOrEqual(x)
      expect(scale('scaleY')).toBeGreaterThanOrEqual(y)
      expect(el.style.transformOrigin).toBe(origin)
      x = scale('scaleX')
      y = scale('scaleY')
    }
    expect([x, y]).toEqual([1, 1])
    expect(el.style.transform).toBe('')
  })

  it('弹窗轻缩放并淡入淡出，入场结束后交还布局', () => {
    const el = mount(<div />)
    const enter = playEnter(el, 'dialog').pause()
    enter.progress(0.3)
    expect(Number(gsap.getProperty(el, 'scaleX'))).toBeGreaterThanOrEqual(0.96)
    expect(Number(gsap.getProperty(el, 'scaleX'))).toBeLessThan(1)
    expect(Number(el.style.opacity)).toBeLessThan(1)
    enter.progress(1)
    expect(el.style.transform).toBe('')
    const exit = playExit(el, 'dialog').pause()
    exit.progress(1)
    expect(Number(gsap.getProperty(el, 'scaleX'))).toBeCloseTo(0.98)
    expect(el.style.opacity).toBe('0')
  })

  it.each(['page', 'pop', 'deal', 'rise'] as const)('%s 只向上滑入且不回弹', (variant) => {
    const el = mount(<div />)
    const tween = playEnter(el, variant).pause()
    let previousY = Number(gsap.getProperty(el, 'y'))
    expect(previousY).toBeGreaterThan(0)
    for (let step = 1; step <= 20; step++) {
      tween.progress(step / 20)
      const y = Number(gsap.getProperty(el, 'y'))
      expect(y).toBeGreaterThanOrEqual(0)
      expect(y).toBeLessThanOrEqual(previousY)
      expect(gsap.getProperty(el, 'x')).toBe(0)
      expect(gsap.getProperty(el, 'rotation')).toBe(0)
      expect(gsap.getProperty(el, 'scaleX')).toBe(1)
      expect(gsap.getProperty(el, 'scaleY')).toBe(1)
      previousY = y
    }
    expect(previousY).toBe(0)
  })

  it('骨架呼吸生成无限 yoyo 补间且不抛错', () => {
    const el = mount(<div />)
    const tween = playSkeletonPulse(el)
    expect(tween).not.toBeNull()
    expect(tween?.repeat()).toBe(-1)
    expect(tween?.yoyo()).toBe(true)
    tween?.kill()
  })

  it('列表错落对真实 DOM 节点生成补间', () => {
    const el = mount(
      <div>
        <span className="item" />
        <span className="item" />
        <span className="item" />
      </div>,
    )
    const tweens = playStaggerEnter(el, '.item', 'deal')
    expect(tweens).toHaveLength(3)
    tweens.forEach((tween) => tween.kill())
  })

  it('视图 presence 在真实挂载下首帧直接渲染目标值', () => {
    const el = mount(<Probe />)
    expect(el.querySelector('[data-leaving]')?.getAttribute('data-leaving')).toBe('false')
  })

  it('首页在切换游戏后重新挂载时完整显示相同文字，并播放改过的文字', () => {
    const view = (text?: string) => <StrictMode>{text && <HomeTextProbe text={text} />}</StrictMode>
    const el = mount(view('上一款游戏'))
    const characters = () => Array.from(el.querySelectorAll<HTMLElement>('[data-char]'))
    act(() => root!.render(view('当前游戏')))
    expect(gsap.getTweensOf(characters())).toHaveLength(2)

    act(() => root!.render(view()))
    act(() => root!.render(view('当前游戏')))
    expect(characters().map((char) => [char.style.opacity, char.style.visibility])).toEqual([
      ['', ''],
      ['', ''],
    ])
    expect(gsap.getTweensOf(characters())).toHaveLength(0)

    act(() => root!.render(view()))
    act(() => root!.render(view('另一款游戏')))
    const tweens = gsap.getTweensOf(characters())
    expect(tweens).toHaveLength(2)
    act(() => tweens.forEach((tween) => tween.progress(1)))
    expect(characters().map((char) => [char.style.opacity, char.style.visibility])).toEqual([
      ['', ''],
      ['', ''],
    ])
  })

  it('回到同一游戏页时重播标题，再通知标题图入场', () => {
    const onTitleDone = vi.fn()
    const game = (
      <StrictMode>
        <HomeTextProbe text="当前游戏" onTitleDone={onTitleDone} />
      </StrictMode>
    )
    const el = mount(game)
    const titleTweens = () => gsap.getTweensOf(el.querySelector('h1 [data-char]'))
    expect(titleTweens()).toHaveLength(1)
    expect(onTitleDone).not.toHaveBeenCalled()
    act(() => titleTweens().forEach((tween) => tween.progress(1)))
    expect(onTitleDone).toHaveBeenCalledTimes(1)

    act(() => root!.render(null))
    act(() => root!.render(game))
    expect(titleTweens()).toHaveLength(1)
    expect(onTitleDone).toHaveBeenCalledTimes(1)
    act(() => titleTweens().forEach((tween) => tween.progress(1)))
    expect(onTitleDone).toHaveBeenCalledTimes(2)
  })

  it('快速导航只提交最后一个页面，且取消导航恢复原页面', () => {
    const el = mount(<Probe />)
    const stage = el.firstElementChild as HTMLDivElement
    act(() => root!.render(<Probe target="b" />))
    expect(stage.textContent).toBe('a')
    expect(stage.dataset.leaving).toBe('true')
    act(() => root!.render(<Probe target="a" />))
    expect(stage.textContent).toBe('a')
    expect(stage.dataset.leaving).toBe('false')
    act(() => root!.render(<Probe target="b" />))
    act(() => root!.render(<Probe target="c" />))
    act(() => {
      gsap.getTweensOf(stage).forEach((tween) => tween.progress(1))
    })
    expect(stage.textContent).toBe('c')
    expect(stage.dataset.leaving).toBe('false')
    act(() => {
      gsap.getTweensOf(stage).forEach((tween) => tween.progress(1))
    })
    expect(stage.style.opacity).toBe('')
  })
})
