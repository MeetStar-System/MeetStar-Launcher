import { useEffect, type RefObject } from 'react'
import { contrastRatio } from './theme'

// 顶栏与侧栏容器也在列：两条虚线分区边要跟随壁纸明暗取色
const CONTROLS =
  '.titlebar, .sidebar, .brand, .title-account, .title-theme, .win-btn, .sidebar .game-row'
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

/** 仅在首页有背景图时为透明控件选色。图片解码失败时沿用主题前景色。 */
export function useHomeChrome(
  frameRef: RefObject<HTMLDivElement | null>,
  imageUrl: string | null,
  dim: number,
  blur: number,
  saturation: number,
  theme: 'light' | 'dark',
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
        context.fillStyle =
          style.getPropertyValue('--wallpaper-shade-color').trim() ||
          style.getPropertyValue('--backdrop-dim-color').trim() ||
          canvasColor
        context.fillRect(0, 0, width, height)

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
      frame.querySelectorAll(CONTROLS).forEach((control) => {
        const target = control.querySelector('.row-emblem') ?? control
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
  }, [frameRef, imageUrl, dim, blur, saturation, theme])
}
