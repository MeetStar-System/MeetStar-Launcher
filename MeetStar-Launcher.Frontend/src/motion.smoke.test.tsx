import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// jsdom 不实现 matchMedia；prefersReducedMotion 的 try/catch 会按 false 处理，
// 这里补一个显式实现，避免把「环境不支持」误当成降级路径来验证。
vi.stubGlobal('matchMedia', () => ({ matches: false }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
import gsap from 'gsap'
import {
  easeOf,
  playEnter,
  playSkeletonPulse,
  playStaggerEnter,
  useNewsTurn,
  useTaglineChars,
  useTitleChars,
  useViewPresence,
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
  afterEach(() => {
    act(() => root?.unmount())
    host?.remove()
    root = null
    host = null
    gsap.globalTimeline.clear()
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

  it.each(['page', 'pop', 'menu', 'deal', 'rise'] as const)('%s 只向上滑入且不回弹', (variant) => {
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
