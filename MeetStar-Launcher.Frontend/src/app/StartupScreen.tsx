import { closeWindow, startDraggingWindow } from '../api/windowApi'
import { hasHost } from '../api/ipc'
import IconButton from '../components/ui/IconButton'
import { useLocale } from '../i18n/react'
import { useTypeChars } from '../motion'
import './StartupScreen.css'

const progress = { starting: 0, library: 1, plugins: 2, interface: 3 }

/** 以完成的加载阶段表示进度，名称逐字显现时保留完整的读屏名称。 */
export default function StartupScreen({
  stage,
  ready,
  onTyped,
}: {
  stage: keyof typeof progress
  ready: boolean
  onTyped: () => void
}) {
  const { t } = useLocale()
  const title = t('home.title')
  const chars = Array.from(title)
  const ref = useTypeChars(title, true, onTyped)
  const value = ready ? 4 : progress[stage]
  return (
    <section className="startup-screen" aria-label={title}>
      {hasHost() && (
        <header
          onMouseDown={(event) => {
            if (event.button === 0 && event.target === event.currentTarget)
              void startDraggingWindow()
          }}
        >
          <IconButton icon="x" label={t('titlebar.close')} onClick={() => void closeWindow()} />
        </header>
      )}
      <div className="home-star" aria-hidden="true" />
      <p ref={ref} aria-hidden="true">
        {chars.map((char, index) => (
          <span key={index} data-char>
            {char}
          </span>
        ))}
      </p>
      <div
        className="startup-progress"
        role="progressbar"
        aria-label={t('common.loading')}
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={value}
      >
        <span
          style={{
            transform: `scaleX(${value / 4})`,
            transitionDuration: `var(--dur-enter), calc(var(--dur-press) * ${chars.length})`,
          }}
        />
      </div>
    </section>
  )
}
