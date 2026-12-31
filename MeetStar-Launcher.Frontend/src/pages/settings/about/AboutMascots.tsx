import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocale } from '../../../i18n/react'
import { playExit, playFadeIn, prefersReducedMotion, motionSpeed } from '../../../motion'
import sprite from '../../../assets/mascots.png'
import './AboutMascots.css'

interface Speech {
  key: string
  visible: boolean
}

function SpeechBubble({ speech, side }: { speech: Speech; side: 'left' | 'right' }) {
  const { t } = useLocale()
  const text = t('settings.about.mascotLines.' + speech.key)
  const bubble = useRef<HTMLSpanElement>(null)
  const typed = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const box = bubble.current
    const content = typed.current
    if (!box || !content) return
    const reduced = prefersReducedMotion()
    if (!speech.visible) {
      if (reduced) {
        box.style.opacity = '0'
        return
      }
      const exit = playExit(box, 'fade')
      return () => {
        exit.kill()
      }
    }
    if (reduced) {
      box.style.opacity = '1'
      content.textContent = text
      return
    }
    const enter = playFadeIn(box)
    const characters = Array.from(text)
    let count = 1
    content.textContent = characters[0]
    const timer = window.setInterval(
      () => {
        content.textContent = characters.slice(0, ++count).join('')
        if (count >= characters.length) window.clearInterval(timer)
      },
      58 / Number(motionSpeed()),
    )
    return () => {
      window.clearInterval(timer)
      enter.kill()
    }
  }, [speech, text])

  return (
    <span
      ref={bubble}
      className={'mascot-speech mascot-speech-' + side}
      aria-hidden={!speech.visible}
    >
      {/* 用整句预留宽度，避免逐字显示时气泡和指向角来回移动。 */}
      <span className="mascot-measure" aria-hidden="true">
        {text}
      </span>
      <span ref={typed} aria-hidden="true" />
      <span className="mascot-announcement" aria-live="polite">
        {speech.visible ? text : ''}
      </span>
    </span>
  )
}

/** 关于页的互动装饰，素材不可用时让出空间。 */
export default function AboutMascots() {
  const { t } = useLocale()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [lines, setLines] = useState<(Speech | null)[]>([null, null])
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const target = canvas.current
    if (!target || failed) return
    const timers: number[] = []
    const clicks = [0, 0]
    let disposed = false
    let destroy: (() => void) | undefined
    const hide = () => {
      if (!disposed) setFailed(true)
    }
    function dismiss(actor: number) {
      window.clearTimeout(timers[actor])
      setLines((old) =>
        old.map((line, i) => (i === actor && line?.visible ? { ...line, visible: false } : line)),
      )
    }
    void import('./mascotMotion.js')
      .then(({ mountMascots }) => {
        if (disposed) return
        destroy = mountMascots(target, sprite, hide, (reaction, actor) => {
          if (reaction === 'rest') {
            dismiss(0)
            dismiss(1)
            return
          }
          const key =
            reaction === 'click'
              ? 'click' + (actor + 2 * (clicks[actor]++ % 2))
              : reaction === 'hover' || reaction === 'repeat'
                ? reaction + actor
                : reaction
          const speaker = ['checking', 'offline', 'sleep'].includes(reaction) ? 1 : actor
          dismiss(1 - speaker)
          window.clearTimeout(timers[speaker])
          setLines((old) => old.map((line, i) => (i === speaker ? { key, visible: true } : line)))
          timers[speaker] = window.setTimeout(() => dismiss(speaker), 2600)
        }).destroy
      })
      .catch(hide)
    return () => {
      disposed = true
      timers.forEach((timer) => window.clearTimeout(timer))
      destroy?.()
    }
  }, [failed])

  if (failed) return null
  return (
    <>
      {lines[0] && <SpeechBubble speech={lines[0]} side="left" />}
      {lines[1] && <SpeechBubble speech={lines[1]} side="right" />}
      <button
        type="button"
        className="about-mascots"
        aria-label={t('settings.about.mascots')}
        onClick={(event) => {
          if (event.detail === 0 && event.target !== canvas.current) canvas.current?.click()
        }}
      >
        <canvas ref={canvas} width="100" height="100" aria-hidden="true" />
      </button>
    </>
  )
}
