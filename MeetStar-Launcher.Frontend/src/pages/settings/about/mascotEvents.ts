/** 更新服务通知关于页的动画状态。页面未挂载时忽略。 */
export type MascotUpdate = 'checking' | 'available' | 'current' | 'offline'

export type Reaction = MascotUpdate | 'enter' | 'hover' | 'click' | 'repeat' | 'sleep' | 'rest'

/** 仅传递检查结果，不发起下载或修改版本信息。 */
export function notifyMascotUpdate(status: MascotUpdate): void {
  window.dispatchEvent(new CustomEvent('meetstar:mascot-update', { detail: status }))
}

/** 统一处理连击、休眠与状态优先级。卸载时取消全部计时和监听。 */
export function bindMascotEvents(
  canvas: HTMLCanvasElement,
  play: (reaction: Reaction, actor: number) => void,
): () => void {
  const abort = new AbortController()
  const options = { signal: abort.signal }
  let idle: number | undefined
  let end: number | undefined
  let lastClick = -Infinity
  let previous = -1
  let hovered = -1
  let active: Reaction = 'rest'
  let updating = false

  function show(reaction: Reaction, actor = 0, duration = 0): void {
    window.clearTimeout(end)
    active = reaction
    canvas.dataset.reaction = reaction
    play(reaction, actor)
    if (duration)
      end = window.setTimeout(() => {
        updating = false
        show(hovered < 0 ? 'rest' : 'hover', hovered)
      }, duration)
  }

  function activity(): void {
    window.clearTimeout(idle)
    if (active === 'sleep') show('rest')
    idle = window.setTimeout(() => {
      if (!updating && !document.hidden) show('sleep')
    }, 60000)
  }

  function update(status: MascotUpdate): void {
    activity()
    updating = true
    previous = -1
    show(status, 0, status === 'checking' ? 30000 : 3000)
  }
  function point(event: MouseEvent): number {
    return event.offsetX < canvas.clientWidth / 2 ? 0 : 1
  }
  function hover(event: PointerEvent): void {
    if (event.pointerType === 'touch') return
    const actor = point(event)
    if (
      !updating &&
      (active === 'enter' ||
        active === 'rest' ||
        active === 'sleep' ||
        (active === 'hover' && actor !== hovered))
    ) {
      show('hover', actor)
    }
    hovered = actor
  }

  canvas.addEventListener('pointerenter', hover, options)
  canvas.addEventListener('pointermove', hover, options)
  canvas.addEventListener(
    'pointerleave',
    () => {
      hovered = -1
      if (active === 'hover') show('rest')
    },
    options,
  )
  canvas.addEventListener(
    'click',
    (event) => {
      activity()
      if (updating) return
      const actor = point(event)
      const now = performance.now()
      show(previous === actor && now - lastClick <= 450 ? 'repeat' : 'click', actor, 2080)
      previous = actor
      lastClick = now
    },
    options,
  )
  for (const name of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'visibilitychange']) {
    document.addEventListener(name, activity, { ...options, passive: true, capture: true })
  }
  window.addEventListener('offline', () => update('offline'), options)
  window.addEventListener(
    'meetstar:mascot-update',
    (event) => {
      const status = (event as CustomEvent<unknown>).detail
      if (
        status === 'checking' ||
        status === 'available' ||
        status === 'current' ||
        status === 'offline'
      )
        update(status)
    },
    options,
  )
  activity()
  show('enter', 0, 2600)
  return () => {
    abort.abort()
    window.clearTimeout(idle)
    window.clearTimeout(end)
    delete canvas.dataset.reaction
  }
}
