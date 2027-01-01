import { useRef, useState } from 'react'
import { LocaleProvider, useLocale } from '../../i18n/react'
import {
  motionSpeed,
  motionSpeeds,
  previewMotionSpeed,
  useForceMountPresence,
  useLayoutMotion,
} from '../../motion'
import Btn from '../../components/ui/Btn'
import ActionLabel from '../../components/ui/ActionLabel'
import Icon from '../../components/ui/Icon'
import IconButton from '../../components/ui/IconButton'
import ModalDialog from '../../components/ui/ModalDialog'
import Segmented from '../../components/ui/Segmented'
import Switch from '../../components/ui/Switch'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import './MotionPreview.css'

function Samples() {
  const { t } = useLocale()
  const [items, setItems] = useState([1, 2, 3])
  const next = useRef(4)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [hidden, attach] = useForceMountPresence(expanded, 'disclosure')
  const [open, setOpen] = useState(false)
  const origin = useRef<HTMLButtonElement>(null)
  const list = useLayoutMotion(!loading, '[data-layout-key]', Infinity, true)
  return (
    <>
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
              {t(loading ? 'common.loading' : 'gamePreferences.reload')}
            </ActionLabel>
          </Btn>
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
          <Btn
            disabled={loading}
            onClick={() => {
              const id = next.current++
              setItems((current) => [id, ...current])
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
        <div className="sample-list" ref={list}>
          {loading ? (
            <SkeletonGroup handoff shapes={3} />
          ) : (
            items.map((id) => (
              <div key={id} data-layout-key={id} className="sample-row">
                <Icon name="device-gamepad-2" size={22} />
                <strong>{t('settings.motion.item', { index: id })}</strong>
                <IconButton
                  icon="trash"
                  label={t('common.delete') + ' ' + id}
                  onClick={() => setItems((current) => current.filter((n) => n !== id))}
                />
              </div>
            ))
          )}
        </div>
      </section>
    </>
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
          options={motionSpeeds.map((value) => ({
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
