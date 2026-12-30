import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindMascotEvents, notifyMascotUpdate } from './mascotEvents'

let canvas: HTMLCanvasElement
const play = vi.fn()
let dispose: () => void

beforeEach(() => {
  vi.useFakeTimers()
  canvas = document.createElement('canvas')
  Object.defineProperty(canvas, 'clientWidth', { value: 200 })
  document.body.append(canvas)
  dispose = bindMascotEvents(canvas, play)
})

afterEach(() => {
  dispose()
  canvas.remove()
  play.mockClear()
  vi.useRealTimers()
})

function click(x: number): void {
  const event = new MouseEvent('click')
  Object.defineProperty(event, 'offsetX', { value: x })
  canvas.dispatchEvent(event)
}

it('入场后响应悬停，只有同一角色在连击间隔内触发额外反馈', () => {
  expect(play).toHaveBeenLastCalledWith('enter', 0)
  vi.advanceTimersByTime(1500)
  canvas.dispatchEvent(new MouseEvent('pointerenter'))
  expect(play).toHaveBeenLastCalledWith('hover', 0)
  click(30)
  expect(play).toHaveBeenLastCalledWith('click', 0)
  click(180)
  expect(play).toHaveBeenLastCalledWith('click', 1)
  vi.advanceTimersByTime(400)
  click(180)
  expect(play).toHaveBeenLastCalledWith('repeat', 1)
  vi.advanceTimersByTime(451)
  click(180)
  expect(play).toHaveBeenLastCalledWith('click', 1)
})

it.each(['available', 'current', 'offline'] as const)('检查期间优先展示更新结果 %s', (status) => {
  notifyMascotUpdate('checking')
  click(20)
  expect(canvas.dataset.reaction).toBe('checking')
  notifyMascotUpdate(status)
  canvas.dispatchEvent(new MouseEvent('pointerenter'))
  expect(canvas.dataset.reaction).toBe(status)
  vi.advanceTimersByTime(3000)
  expect(canvas.dataset.reaction).toBe('hover')
})

it('断网、无操作、键盘唤醒和卸载', () => {
  window.dispatchEvent(new Event('offline'))
  expect(canvas.dataset.reaction).toBe('offline')
  vi.advanceTimersByTime(60000)
  expect(canvas.dataset.reaction).toBe('sleep')
  document.dispatchEvent(new KeyboardEvent('keydown'))
  expect(canvas.dataset.reaction).toBe('rest')
  dispose()
  play.mockClear()
  notifyMascotUpdate('checking')
  vi.advanceTimersByTime(61000)
  expect(play).not.toHaveBeenCalled()
})
