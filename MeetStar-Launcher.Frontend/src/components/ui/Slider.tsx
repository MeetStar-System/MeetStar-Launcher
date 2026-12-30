import { useRef } from 'react'
import { useSliderMotion } from '../../motion'
import './Slider.css'

interface SliderProps {
  label: string
  value: number
  max: number
  text?: string
  onPreview: (value: number) => void
  onCommit: (value: number) => void
}

/** 拖动和按键期间只预览，释放或失焦后提交一次最后的输入。 */
export default function Slider({ label, value, max, text, onPreview, onCommit }: SliderProps) {
  const { track, draggingRef, grip } = useSliderMotion((value / max) * 100)
  const pending = useRef<number | null>(null)
  function finish(): void {
    draggingRef.current = false
    grip(false)
    const next = pending.current
    pending.current = null
    if (next !== null) onCommit(next)
  }
  return (
    <span className="range-control" ref={track}>
      <span className="range-track" aria-hidden="true">
        <span />
      </span>
      <input
        type="range"
        min={0}
        max={max}
        value={value}
        aria-label={label}
        aria-valuetext={text}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          grip(true)
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) draggingRef.current = true
        }}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber
          pending.current = next
          onPreview(next)
        }}
        onPointerUp={finish}
        onLostPointerCapture={finish}
        onPointerCancel={finish}
        onKeyUp={finish}
        onBlur={finish}
      />
    </span>
  )
}
