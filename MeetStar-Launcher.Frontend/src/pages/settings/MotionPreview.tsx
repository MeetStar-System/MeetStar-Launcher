import { useEffect, useRef, useState } from 'react'
import { LocaleProvider, useLocale } from '../../i18n/react'
import {
  playDeleteMark,
  inspectMotion,
  motionSpeed,
  previewSpeeds,
  previewMotionSpeed,
  useForceMountPresence,
  useGameTabMotion,
  useLayoutMotion,
} from '../../motion'
import Btn from '../../components/ui/Btn'
import ActionLabel from '../../components/ui/ActionLabel'
import Icon from '../../components/ui/Icon'
import SearchInput from '../../components/ui/SearchInput'
import IconButton from '../../components/ui/IconButton'
import ModalDialog from '../../components/ui/ModalDialog'
import Segmented from '../../components/ui/Segmented'
import Slider from '../../components/ui/Slider'
import Select from '../../components/ui/Select'
import Switch from '../../components/ui/Switch'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import './MotionPreview.css'

function Samples() {
  const { t } = useLocale()
  const sample = (id: number) => ({ id, title: t('settings.motion.item', { index: id }) })
  const [items, setItems] = useState(() => [1, 2, 3].map(sample))
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const visible = items.filter((item) =>
    item.title.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const next = useRef(4)
  const [radius, setRadius] = useState(12)
  const [choice, setChoice] = useState('1')
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [hidden, attach] = useForceMountPresence(expanded, 'disclosure')
  const [removal, setRemoval] = useState<{ id: number; title: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deleteMark = useRef<SVGSVGElement>(null)
  const [open, setOpen] = useState(false)
  const origin = useRef<HTMLButtonElement>(null)
  const [tab, setTab] = useState('game')
  const panel = useGameTabMotion(tab === 'game' ? 0 : 1)
  const list = useLayoutMotion(!loading, '[data-layout-key]', Infinity, true)
  return (
    <>
      <section>
        <div className="sample-actions">
          <h2>{t('settings.motion.navigation')}</h2>
          <IconButton
            icon="device-gamepad-2"
            label={t('sessions.game')}
            onClick={() => setTab('game')}
          />
          <IconButton
            icon="settings"
            label={t('sessions.settings')}
            onClick={() => setTab('settings')}
          />
        </div>
        <div className="sample-actions">
          <Segmented
            variant="tabs"
            value={tab}
            onChange={setTab}
            label={t('settings.motion.navigation')}
            options={[
              { value: 'game', label: t('sessions.game'), count: items.length },
              { value: 'settings', label: t('sessions.settings') },
            ]}
          />
          <div ref={panel}>{t(tab === 'game' ? 'sessions.game' : 'sessions.settings')}</div>
        </div>
      </section>
      <section>
        <h2>{t('settings.motion.states')}</h2>
        <div className="sample-actions">
          <label>
            {t('settings.motion.wait')}{' '}
            <Switch
              label={t('settings.motion.wait')}
              checked={loading}
              onCheckedChange={setLoading}
            />
          </label>
          <Btn ref={origin} onClick={() => setOpen(true)}>
            {t('settings.motion.dialog')}
          </Btn>
          <Btn
            aria-controls="sample-detail"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name="plus" />
            {t(expanded ? 'settings.motion.collapse' : 'settings.motion.expand')}
          </Btn>
          <Btn
            variant="primary"
            aria-busy={loading}
            disabled={loading}
            onClick={() => setLoading(true)}
          >
            <ActionLabel state={loading ? 'loading' : 'ready'} busy={loading}>
              {!loading && <Icon name="download" />}
              {t(loading ? 'common.loading' : 'gamePreferences.reload')}
            </ActionLabel>
          </Btn>
        </div>
        <div className="sample-actions">
          <Select
            label={t('settings.motion.list')}
            value={choice}
            onChange={setChoice}
            options={[1, 2, 3, 4].map((id) => ({ value: String(id), label: sample(id).title }))}
          />
          <label>
            {t('settings.window.radius')}
            <Slider
              label={t('settings.window.radius')}
              value={radius}
              max={32}
              onPreview={setRadius}
              onCommit={setRadius}
            />
            {radius}px
          </label>
          <IconButton
            icon="folder"
            label={t(expanded ? 'settings.motion.collapse' : 'settings.motion.expand')}
            onClick={() => setExpanded(!expanded)}
          />
        </div>
        <div
          className="sample-detail"
          ref={attach}
          id="sample-detail"
          hidden={hidden}
          inert={!expanded}
        >
          <p>{t('settings.motion.note')}</p>
        </div>
        <ModalDialog
          open={open}
          originRef={origin}
          title={t('settings.motion.preview')}
          onClose={() => setOpen(false)}
          footer={
            <Btn variant="primary" onClick={() => setOpen(false)}>
              {t('common.close')}
            </Btn>
          }
        >
          <p>{t('settings.motion.note')}</p>
        </ModalDialog>
      </section>
      <section>
        <div className="sample-actions">
          <h2>{t('settings.motion.list')}</h2>
          <IconButton
            icon="search"
            label={t('workshop.search')}
            onClick={() => {
              setSearching(!searching)
              setQuery('')
            }}
          />
          <Btn
            disabled={loading}
            onClick={() => {
              const id = next.current++
              setQuery('')
              setItems((current) => [sample(id), ...current])
            }}
          >
            <Icon name="plus" />
            {t('settings.motion.add')}
          </Btn>
          <Btn
            disabled={loading || items.length < 2}
            onClick={() => setItems((current) => [...current].reverse())}
          >
            {t('settings.motion.reorder')}
          </Btn>
        </div>
        {searching && (
          <SearchInput
            label={t('gameOptions.search')}
            value={query}
            className="sample-search"
            onChange={setQuery}
          />
        )}
        <div className="sample-list" ref={list}>
          {loading ? (
            <SkeletonGroup handoff shapes={3} />
          ) : !visible.length ? (
            <p>{t('gameOptions.noResults')}</p>
          ) : (
            visible.map(({ id, title }) => (
              <div
                key={id}
                data-layout-key={id}
                className="sample-row"
                style={{ borderRadius: radius }}
              >
                <Icon name="device-gamepad-2" size={22} />
                <strong>{title}</strong>
                <IconButton
                  icon="copy"
                  label={t('mods.copy') + ' ' + id}
                  onClick={() => {
                    const copy = { id: next.current++, title: t('mods.copyName', { name: title }) }
                    setItems((current) =>
                      current.flatMap((item) => (item.id === id ? [item, copy] : [item])),
                    )
                  }}
                />
                <IconButton
                  icon="trash"
                  label={t('common.delete') + ' ' + id}
                  onClick={() => setRemoval({ id, title })}
                />
              </div>
            ))
          )}
        </div>
      </section>
      <ModalDialog
        compact
        open={removal !== null}
        title={t('common.delete')}
        tone="danger"
        deleteMarkRef={deleteMark}
        onClose={() => {
          if (!deleting) setRemoval(null)
        }}
        footer={
          <>
            <Btn data-dialog-cancel disabled={deleting} onClick={() => setRemoval(null)}>
              {t('common.cancel')}
            </Btn>
            <Btn
              variant="danger"
              disabled={deleting}
              aria-busy={deleting}
              onClick={async () => {
                setDeleting(true)
                setItems((current) => current.filter((item) => item.id !== removal?.id))
                await playDeleteMark(deleteMark.current)
                setRemoval(null)
                setDeleting(false)
              }}
            >
              {t('common.delete')}
            </Btn>
          </>
        }
      >
        <p>{removal?.title}</p>
      </ModalDialog>
    </>
  )
}

function MotionInspector() {
  const { t } = useLocale()
  const [kind, select] = useState<'pop' | 'dialog' | 'menu'>('pop')
  const [visible, show] = useState(true)
  const [revision, replay] = useState(0)
  const [hidden, attach] = useForceMountPresence(visible, kind)
  const timers = useRef<number[]>([])
  function stop() {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    timers.current = []
  }
  useEffect(() => stop, [])
  const info = inspectMotion(kind, !visible)
  const options = (
    [
      ['pop', 'card'],
      ['dialog', 'panel'],
      ['menu', 'menu'],
    ] as const
  ).map(([value, key]) => ({ value, label: t('settings.motion.' + key) }))
  function play(mode: 'enter' | 'exit' | 'repeat') {
    stop()
    if (mode === 'repeat') {
      const delay = Math.max(30, Math.round(inspectMotion(kind, true).duration * 0.6))
      if (!info.duration) {
        show(true)
        return
      }
      show(false)
      timers.current = [true, false, true, false, true].map((next, i) =>
        window.setTimeout(() => show(next), delay * (i + 1)),
      )
      return
    }
    if (mode === 'enter' && visible) replay((n) => n + 1)
    show(mode === 'enter')
  }
  return (
    <section className="motion-inspector">
      <div className="sample-actions">
        <h2>{t('settings.motion.inspect')}</h2>
        <Segmented
          value={kind}
          options={options}
          label={t('settings.motion.inspect')}
          onChange={(value) => {
            stop()
            select(value)
            show(true)
            replay((n) => n + 1)
          }}
        />
      </div>
      <div className="motion-bench">
        <div className="motion-stage">
          <div
            key={revision}
            hidden={hidden}
            inert={!visible}
            ref={attach}
            className={'probe-' + kind}
          >
            {kind === 'menu' ? (
              <div role="menu">
                {options.map((item) => (
                  <span role="menuitem" key={item.value}>
                    {item.label}
                  </span>
                ))}
              </div>
            ) : (
              <>
                <Icon name={kind === 'dialog' ? 'settings' : 'device-gamepad-2'} size={22} />
                <strong>{options.find((item) => item.value === kind)?.label}</strong>
              </>
            )}
          </div>
        </div>
        <div className="motion-readout">
          <svg viewBox="-.1 -.25 1.2 1.5" aria-hidden="true">
            <path d="M0 0V1H1" stroke="var(--line-strong)" strokeWidth=".018" fill="none" />
            {info.path && (
              <path
                transform="translate(0 1) scale(1 -1)"
                d={info.path}
                fill="none"
                stroke="var(--accent-text)"
                strokeWidth=".035"
              />
            )}
          </svg>
          <div>
            <strong>
              {t(visible ? 'settings.motion.enter' : 'settings.motion.exit')} ·{' '}
              {Math.round(info.duration)} ms
            </strong>
            <code>{info.curve}</code>
          </div>
        </div>
      </div>
      <div className="sample-actions">
        <Btn onClick={() => play('enter')}>{t('settings.motion.enter')}</Btn>
        <Btn disabled={!visible} onClick={() => play('exit')}>
          {t('settings.motion.exit')}
        </Btn>
        <Btn onClick={() => play('repeat')}>{t('settings.motion.repeat')}</Btn>
      </div>
    </section>
  )
}

function Preview() {
  const { t } = useLocale()
  const [speed, setSpeed] = useState(motionSpeed)
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light')
  const [revision, replay] = useState(0)
  return (
    <main className="motion-preview">
      <header className="sample-actions">
        <h1>{t('settings.motion.preview')}</h1>
        <Segmented
          label={t('settings.nav.theme')}
          options={['light', 'dark'].map((value) => ({
            value,
            label: t('settings.theme.' + value),
          }))}
          value={theme}
          onChange={(value) => {
            document.documentElement.dataset.theme = value
            setTheme(value)
          }}
        />
        <Btn onClick={() => replay((n) => n + 1)}>
          <Icon name="refresh" />
          {t('settings.motion.replay')}
        </Btn>
      </header>
      <div className="sample-actions">
        <strong>{t('settings.motion.title')}</strong>
        <Segmented
          label={t('settings.motion.title')}
          options={previewSpeeds.map((value) => ({
            value,
            label: value === '0' ? t('settings.motion.off') : value + '×',
          }))}
          value={speed}
          onChange={(value) => {
            previewMotionSpeed(value)
            setSpeed(value)
            replay((n) => n + 1)
          }}
        />
      </div>
      <MotionInspector key={speed + '-' + revision} />
      <Samples key={revision} />
    </main>
  )
}

/** 独立开发入口，仅操作内存里的示例数据。 */
export default function MotionPreview() {
  return (
    <LocaleProvider>
      <Preview />
    </LocaleProvider>
  )
}
