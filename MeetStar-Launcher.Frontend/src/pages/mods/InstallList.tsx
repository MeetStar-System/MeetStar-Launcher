import { hasHost } from '../../api/ipc'
import {
  steamSubscriptions,
  planWorkshop,
  enqueueWorkshop,
  cancelWorkshop,
  type WorkshopPlan,
} from '../../api/mods'
import FloatingActionBar from '../../components/ui/FloatingActionBar'
import IconButton from '../../components/ui/IconButton'
import { useEffect, useRef, useState } from 'react'
import Btn from '../../components/ui/Btn'
import ActionLabel from '../../components/ui/ActionLabel'
import Icon from '../../components/ui/Icon'
import ModalDialog from '../../components/ui/ModalDialog'
import { useLocale } from '../../i18n/react'
import { useForceMountPresence } from '../../motion'
import { subscribeSelection, type useInstallQueue } from './installQueue'

interface Props {
  game: string
  queue: ReturnType<typeof useInstallQueue>
  locked: boolean
  installed: ReadonlyMap<string, { isAvailable: boolean }>
  errorMessage: (error: unknown) => string
  onSubscribed: (ids: string[]) => void
}

/** 浮栏只预览选择。确认后由宿主提交，离开页面后可在下载管理取消剩余项。 */
export default function InstallList({
  game,
  queue,
  locked,
  installed,
  errorMessage,
  onSubscribed,
}: Props) {
  const { t } = useLocale()
  const { items, open, setOpen, replace, remove } = queue
  const [hidden, ref] = useForceMountPresence(items.length > 0, 'pop')
  const [stopping, setStopping] = useState(false)
  const [running, setRunning] = useState(false)
  const [current, setCurrent] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState('')
  const [completed, setCompleted] = useState(0)
  const review = useRef<HTMLButtonElement>(null)
  const [plan, setPlan] = useState<WorkshopPlan | null>(null)
  const [planning, setPlanning] = useState(false)
  const stop = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      stop.current = true
    }
  }, [])
  const pending = items.filter((item) => !installed.get('steam:' + item.id)?.isAvailable)
  const failed = pending.filter((item) => errors[item.id])
  function close() {
    if (running) return
    setPlan(null)
    setOpen(false)
    setFailure('')
    setCompleted(0)
    setErrors({})
  }
  async function submit(retry = false) {
    if (running || locked) return
    stop.current = false
    setRunning(true)
    setFailure('')
    let rest = items
    try {
      if (!plan) {
        setPlanning(true)
        const preview = await planWorkshop(
          game,
          (retry ? failed : pending).map((item) => item.id),
        )
        if (preview) {
          if (alive.current && !stop.current) setPlan(preview)
          return
        }
      } else {
        setCurrent(plan.ids[0])
        function reconcile(ids: string[]) {
          if (!alive.current) return
          const left = items.filter((item) => !ids.includes(item.id))
          replace(left)
          setCompleted((n) => n + items.length - left.length)
          if (ids.length) onSubscribed(ids)
        }
        try {
          reconcile(await enqueueWorkshop(plan.planId))
        } catch (reason) {
          // 平台可能已完成批次的前几项，失败时只保留尚未确认的目标。
          try {
            reconcile(await steamSubscriptions(game))
          } catch (refreshError) {
            console.warn('工坊订阅核对失败', refreshError)
          }
          throw reason
        } finally {
          setPlan(null)
        }
        return
      }
      await subscribeSelection(game, retry ? failed : pending, {
        stopped: () => stop.current,
        current: setCurrent,
        complete(id, ids) {
          if (!alive.current) return
          rest = rest.filter((item) => item.id !== id)
          replace(rest)
          setCompleted((count) => count + 1)
          onSubscribed(ids)
        },
        failed(id, error) {
          if (alive.current) setErrors((prev) => ({ ...prev, [id]: errorMessage(error) }))
        },
      })
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      setPlanning(false)
      setStopping(false)
      setRunning(false)
      setCurrent('')
    }
  }
  return (
    <>
      {!hidden && (
        <FloatingActionBar
          ref={ref}
          summary={
            <>
              <Icon name="download" size={18} />
              <strong aria-live="polite">{t('workshop.queue', { count: items.length })}</strong>
            </>
          }
        >
          <Btn ref={review} variant="primary" onClick={() => setOpen(true)}>
            {t('workshop.review')}
            <Icon name="chevron-right" />
          </Btn>
          <IconButton
            icon="x"
            tooltipSide="top"
            label={t('workshop.clear')}
            disabled={running}
            onClick={() => replace([])}
          />
        </FloatingActionBar>
      )}
      <ModalDialog
        open={open}
        originRef={review}
        title={t('workshop.queue', { count: items.length })}
        icon="download"
        onClose={close}
        footer={
          <>
            {running ? (
              <Btn
                disabled={stopping}
                onClick={() => {
                  setStopping(true)
                  stop.current = true
                  if (plan)
                    void cancelWorkshop(plan.planId).catch((error) =>
                      setFailure(errorMessage(error)),
                    )
                }}
              >
                <ActionLabel state={stopping ? 'stopping' : 'stop'} busy={stopping || !current}>
                  {t(stopping ? 'workshop.stopping' : 'workshop.stop')}
                </ActionLabel>
              </Btn>
            ) : (
              <>
                {!!items.length && (
                  <Btn
                    variant="ghost"
                    onClick={() => {
                      replace([])
                      close()
                    }}
                  >
                    {t('workshop.clear')}
                  </Btn>
                )}
                <Btn onClick={close}>{t('common.close')}</Btn>
                {!!pending.length && (
                  <Btn
                    variant="primary"
                    disabled={locked || !!plan?.unresolved.length}
                    onClick={() => void submit(!!failed.length)}
                  >
                    {plan
                      ? t('workshop.confirm', { count: plan.ids.length })
                      : hasHost()
                        ? t('workshop.checkPlan')
                        : failed.length
                          ? t('workshop.retryCount', { count: failed.length })
                          : t('workshop.confirm', { count: pending.length })}
                  </Btn>
                )}
              </>
            )}
          </>
        }
      >
        <p className="install-hint">{t('workshop.hint')}</p>
        {planning && <p role="status">{t('workshop.planning')}</p>}
        {plan && (
          <div className="install-hint">
            <p>
              {t('workshop.order')}
              {plan.ids.map((id, index) => (
                <span key={id}>
                  {' '}
                  {index > 0 ? ' → ' : ''}
                  {items.find((item) => item.id === id)?.title || id}
                </span>
              ))}
            </p>
            {!!plan.unresolved.length && (
              <p role="alert">
                {t('workshop.unresolved')} {plan.unresolved.join(', ')}
              </p>
            )}
          </div>
        )}
        {completed > 0 && <p role="status">{t('workshop.completed', { count: completed })}</p>}
        {failure && <p role="alert">{failure}</p>}
        {items.map(({ id, title }) => (
          <div key={id} className="install-row">
            <span>
              {title}
              {installed.get('steam:' + id)?.isAvailable ? (
                <small>{t('workshop.installed')}</small>
              ) : (
                errors[id] && <small role="alert">{errors[id]}</small>
              )}
            </span>
            {current === id && <Icon name="refresh" className="icon-spin" />}
            <IconButton
              icon="x"
              tooltipSide="top"
              disabled={running || !!plan}
              label={t('workshop.remove', { name: title })}
              onClick={() => remove(id)}
            />
          </div>
        ))}
      </ModalDialog>
    </>
  )
}
