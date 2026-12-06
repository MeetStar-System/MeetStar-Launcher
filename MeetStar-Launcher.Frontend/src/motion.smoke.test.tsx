import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// jsdom 不实现 matchMedia；prefersReducedMotion 的 try/catch 会按 false 处理，
// 这里补一个显式实现，避免把「环境不支持」误当成降级路径来验证。
vi.stubGlobal('matchMedia', () => ({ matches: false }))
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
import { useRef } from 'react'
import gsap from 'gsap'
import { easeOf, playSkeletonPulse, playStaggerEnter, useViewPresence } from './motion'

/** 真 GSAP + 真 React 渲染的冒烟：其余用例都把 GSAP mock 掉了，
 *  这里验证 CustomEase 注册、无限 repeat 补间与视图 presence 在真实运行时不抛错。
 *  React 的 act 需要 IS_REACT_ACT_ENVIRONMENT 标记，否则每次渲染打一条 stderr。 */
function Probe() {
  const presenceRef = useRef<HTMLDivElement>(null)
  const [, leaving] = useViewPresence<'a' | 'b'>('a')
  return <div ref={presenceRef} data-leaving={String(leaving)} />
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

  it('真 GSAP 下注册具名 CustomEase 并能解析', () => {
    const name = easeOf('--ease-out')
    expect(typeof gsap.parseEase(name)).toBe('function')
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
})
