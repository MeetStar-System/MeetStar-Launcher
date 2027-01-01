import { closeWindow, startDraggingWindow } from '../api/windowApi'
import { hasHost } from '../api/ipc'
import IconButton from '../components/ui/IconButton'
import { useLocale } from '../i18n/react'
import { useStartupWave } from '../motion'
import './StartupScreen.css'

const progress = { starting: 0, library: 1, plugins: 2, interface: 3 }

/** 以完成的加载阶段表示进度，波浪只表示加载仍在进行。 */
export default function StartupScreen({
  stage,
  ready,
}: {
  stage: keyof typeof progress
  ready: boolean
}) {
  const { t } = useLocale()
  const title = t('home.title')
  const wave = useStartupWave()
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
      <p aria-hidden="true">{title}</p>
      <div
        className="startup-progress"
        role="progressbar"
        aria-label={t('common.loading')}
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={value}
      >
        <svg viewBox="0 0 264 14" aria-hidden="true">
          <path className="startup-track" d="M3 7H261" />
          <svg width={6 + value * 64.5} height="14" overflow="hidden">
            <path ref={wave} d={`M-24 7 ${'q6 -6 12 0 t12 0 '.repeat(13)}`} />
          </svg>
        </svg>
      </div>
    </section>
  )
}
