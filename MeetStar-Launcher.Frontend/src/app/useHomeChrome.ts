import { useEffect, type RefObject } from 'react'
import { contrastRatio } from '../appearance/theme'

// 底部三个入口共用所在区域的前景色，避免壁纸局部明暗让单个图标反色。
const SIDEBAR_CONTROLS = '.sidebar, .sb-settings-slot, .sidebar .game-row:not(.sb-settings-slot *)'
const CONTROLS = SIDEBAR_CONTROLS + ', .title-account, .title-theme, .win-btn'
const SAMPLE_SIZE = 160

function sampleInk(image: ImageData, bounds: DOMRect, frame: DOMRect): 'light' | 'dark' {
  const point = (value: number, origin: number, length: number, pixels: number) =>
    Math.max(0, Math.min(pixels - 1, Math.round(((value - origin) / length) * pixels)))
  const left = point(bounds.left, frame.left, frame.width, image.width)
  const right = point(bounds.right, frame.left, frame.width, image.width)
  const top = point(bounds.top, frame.top, frame.height, image.height)
  const bottom = point(bounds.bottom, frame.top, frame.height, image.height)
  const channels = [0, 0, 0]
  const count = (right - left + 1) * (bottom - top + 1)

  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const offset = (y * image.width + x) * 4
      channels[0] += image.data[offset]
      channels[1] += image.data[offset + 1]
      channels[2] += image.data[offset + 2]
    }
  }

  const color =
    '#' +
    channels
      .map((channel) =>
        Math.round(channel / count)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  return contrastRatio('#ffffff', color) > contrastRatio('#000000', color) ? 'light' : 'dark'
}

/** 为首页窗口控件和各页侧栏按壁纸选色。图片解码失败时沿用主题前景色。 */
export function useHomeChrome(
  frameRef: RefObject<HTMLDivElement | null>,
  imageUrl: string | null,
  dim: number,
  blur: number,
  saturation: number,
  theme: 'light' | 'dark',
  sidebarOpacity: number | null = null,
): void {
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || !imageUrl) return

    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return

    const source = new Image()
    let pixels: ImageData | null = null
    let lastWidth = 0
    let lastHeight = 0
    let scheduled = 0

    function clearInk() {
      frame?.querySelectorAll('[data-chrome-ink]').forEach((control) => {
        control.removeAttribute('data-chrome-ink')
      })
    }

    function update() {
      if (!frame || !context || !source.naturalWidth) return
      const bounds = frame.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return

      if (!pixels || bounds.width !== lastWidth || bounds.height !== lastHeight) {
        const scale = SAMPLE_SIZE / Math.max(bounds.width, bounds.height)
        const width = Math.max(1, Math.round(bounds.width * scale))
        const height = Math.max(1, Math.round(bounds.height * scale))
        canvas.width = width
        canvas.height = height
        const style = getComputedStyle(frame)
        const canvasColor = style.getPropertyValue('--canvas').trim()
        const overscan = 2 * blur * scale
        const cover = Math.max(
          (width + 2 * overscan) / source.naturalWidth,
          (height + 2 * overscan) / source.naturalHeight,
        )
        const imageWidth = source.naturalWidth * cover
        const imageHeight = source.naturalHeight * cover

        context.fillStyle = canvasColor
        context.fillRect(0, 0, width, height)
        context.filter = `blur(${blur * scale}px) saturate(${saturation})`
        context.drawImage(
          source,
          (width - imageWidth) / 2,
          (height - imageHeight) / 2,
          imageWidth,
          imageHeight,
        )
        context.filter = 'none'
        context.globalAlpha = dim
        const shade = frame.querySelector('.backdrop-shade')
        context.fillStyle = shade ? getComputedStyle(shade).backgroundColor : canvasColor
        context.fillRect(0, 0, width, height)

        // 非首页只采样侧栏，先叠加用户设置的侧栏底色。
        if (sidebarOpacity !== null) {
          context.globalAlpha = sidebarOpacity
          context.fillStyle = style.getPropertyValue('--pane-solid').trim()
          context.fillRect(0, 0, width, height)
        }

        try {
          pixels = context.getImageData(0, 0, width, height)
        } catch {
          clearInk()
          return
        }
        lastWidth = bounds.width
        lastHeight = bounds.height
      }

      const current = pixels
      if (!current) return
      const controls = sidebarOpacity === null ? CONTROLS : SIDEBAR_CONTROLS
      frame.querySelectorAll(controls).forEach((control) => {
        const target = control.matches('.game-row')
          ? (control.querySelector('.row-emblem') ?? control)
          : control
        control.setAttribute(
          'data-chrome-ink',
          sampleInk(current, target.getBoundingClientRect(), bounds),
        )
      })
    }

    function schedule() {
      cancelAnimationFrame(scheduled)
      scheduled = requestAnimationFrame(update)
    }

    // 侧栏展开、窗口缩放和近期游戏重排会改变采样位置。
    const resize = new ResizeObserver(schedule)
    const mutation = new MutationObserver(schedule)
    resize.observe(frame)
    frame.querySelectorAll('.titlebar-right, .sidebar').forEach((element) => {
      resize.observe(element)
      mutation.observe(element, { childList: true, subtree: true })
    })
    source.onload = schedule
    source.src = imageUrl

    return () => {
      source.onload = null
      cancelAnimationFrame(scheduled)
      resize.disconnect()
      mutation.disconnect()
      clearInk()
    }
  }, [frameRef, imageUrl, dim, blur, saturation, theme, sidebarOpacity])
}
