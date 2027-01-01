import DeleteMark from '../../components/ui/DeleteMark'
import { playDeleteMark, playDialogAction } from '../../motion'
/**
 * 插件管理面板。
 *
 * 挂载时拉一次已安装列表；安装走「挑包 → 预览 → 对话框确认 → 刷新」链路，
 * 拒绝时让宿主清理暂存。系统文件关联带来的路径走「取快照 → 预览 → 回执」队列，
 * 第二实例推送的事件同样并入这条链路。列表每行提供启停、卸载与调用导出函数。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from '../../i18n/react'
import {
  completePendingPluginPath,
  confirmPluginInstall,
  invokePlugin,
  listPlugins,
  PERMISSION_LABEL_KEYS,
  pickPluginPackage,
  preparePluginInstall,
  rejectPluginInstall,
  setPluginEnabled,
  takePendingPluginPaths,
  uninstallPlugin,
  type InstallPreview,
  type InstalledPlugin,
} from '../../api/plugins'
import { notify } from '../../components/ui/toast'
import { BUS_TOPICS, onPluginEvent, onPluginOpenRequested, type UnlistenFn } from '../../api/bus'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import IconButton from '../../components/ui/IconButton'
import Input from '../../components/ui/Input'
import ModalDialog from '../../components/ui/ModalDialog'
import { SkeletonGroup } from '../../components/ui/Skeleton'
import Switch from '../../components/ui/Switch'
import PluginInstallDialog from '../../components/PluginInstallDialog'
import './PluginsView.css'

/** 调用导出函数的结果展示形状。 */
interface InvokeState {
  pluginId: string
  exportName: string
  argsJson: string
  result: string
}

export default function PluginsView() {
  const { t } = useLocale()
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [preview, setPreview] = useState<InstallPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [togglingIds, setTogglingIds] = useState<Set<string>>(() => new Set())
  const [invoke, setInvoke] = useState<InvokeState | null>(null)
  const [removal, setRemoval] = useState<{ plugin: InstalledPlugin; open: boolean } | null>(null)
  const [uninstalling, setUninstalling] = useState(false)
  const installMark = useRef<HTMLSpanElement>(null)
  const deleteMark = useRef<SVGSVGElement>(null)
  const uninstallTrigger = useRef<HTMLButtonElement>(null)
  const invokeTrigger = useRef<HTMLButtonElement>(null)
  const disposed = useRef(false)
  /** 正在处理的文件关联路径：预览对话框关闭前挡住重复入队。 */
  const openBusy = useRef(false)
  /** 当前预览对应的包路径与来源，供确认或拒绝后回执队列。 */
  const installPath = useRef<string | null>(null)
  const previewFromQueue = useRef(false)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await listPlugins()
      if (disposed.current) return
      setPlugins(next)
      setListStatus('ready')
    } catch {
      if (disposed.current) return
      setListStatus((current) => (current === 'ready' ? current : 'failed'))
      notify(t('plugins.loadFailed'), { dismissible: true })
    }
  }, [t])

  /** 预览一个插件包路径；成功打开对话框后由确认或拒绝回执队列。 */
  const openPackage = useCallback(
    async (packagePath: string, fromQueue: boolean): Promise<void> => {
      if (openBusy.current || installPath.current) return
      openBusy.current = true
      try {
        const nextPreview = await preparePluginInstall(packagePath)
        installPath.current = packagePath
        previewFromQueue.current = fromQueue
        if (!disposed.current) setPreview(nextPreview)
      } catch {
        notify(t('plugins.installFailed'), { dismissible: true })
        if (fromQueue) await completePendingPluginPath(packagePath).catch(() => undefined)
      } finally {
        openBusy.current = false
      }
    },
    [t],
  )

  /** 处理队列里的全部待安装路径；逐条串行，避免 PENDING 暂存相互覆盖。 */
  const drainPending = useCallback(async (): Promise<void> => {
    if (openBusy.current) return
    try {
      const paths = await takePendingPluginPaths()
      for (const path of paths) {
        if (disposed.current || installPath.current) return
        await openPackage(path, true)
      }
    } catch {
      notify(t('plugins.installFailed'), { dismissible: true })
    }
  }, [openPackage, t])

  useEffect(() => {
    disposed.current = false
    let cancelled = false
    void refresh()
    const unlisteners: UnlistenFn[] = []
    // 宿主安装、卸载与运行失败都刷新列表；浏览器预览降级为空订阅。
    void Promise.all(
      [BUS_TOPICS.PLUGIN_INSTALLED, BUS_TOPICS.PLUGIN_UNINSTALLED, BUS_TOPICS.PLUGIN_FAILED].map(
        (topic) =>
          onPluginEvent(topic, () => {
            if (!cancelled) void refresh()
          }),
      ),
    ).then((items) => {
      // 组件可能在订阅建立前就卸载；此时立刻取消，避免泄漏监听。
      if (cancelled) {
        items.forEach((stop) => stop())
      } else {
        unlisteners.push(...items)
      }
    })
    // 第二实例双击文件关联：宿主推 `plugin.openRequested`（传输名 `plugin-open-requested`）。
    // 分区已打开时直接读队列，从其他页进入时在挂载后读取。
    let openUnlisten: UnlistenFn | null = null
    void onPluginOpenRequested(() => {
      if (!cancelled) void drainPending()
    }).then((stop) => {
      if (cancelled) stop()
      else openUnlisten = stop
    })
    void drainPending()
    return () => {
      cancelled = true
      disposed.current = true
      unlisteners.forEach((stop) => stop())
      openUnlisten?.()
    }
  }, [drainPending, refresh])

  const handleInstall = async (): Promise<void> => {
    try {
      const packagePath = await pickPluginPackage()
      if (!packagePath) return
      await openPackage(packagePath, false)
    } catch {
      notify(t('plugins.installFailed'), { dismissible: true })
    }
  }

  const handleConfirm = async (granted: string[]): Promise<void> => {
    setBusy(true)
    const fromQueue = previewFromQueue.current
    const path = installPath.current
    try {
      await confirmPluginInstall(granted)
      await playDialogAction(installMark.current, 'install')
      if (!disposed.current) setPreview(null)
      if (fromQueue && path) {
        await completePendingPluginPath(path).catch(() => undefined)
      }
      installPath.current = null
      await refresh()
      if (!disposed.current) void drainPending()
    } catch {
      notify(t('plugins.installFailed'), { dismissible: true })
    } finally {
      if (!disposed.current) setBusy(false)
    }
  }

  const handleReject = async (): Promise<void> => {
    const path = installPath.current
    const fromQueue = previewFromQueue.current
    setPreview(null)
    await rejectPluginInstall().catch(() =>
      notify(t('plugins.installFailed'), { dismissible: true }),
    )
    if (fromQueue && path) {
      await completePendingPluginPath(path).catch(() => undefined)
    }
    installPath.current = null
    if (!disposed.current) void drainPending()
  }

  const handleSetEnabled = async (pluginId: string, enabled: boolean): Promise<void> => {
    setTogglingIds((current) => new Set(current).add(pluginId))
    try {
      const updated = await setPluginEnabled(pluginId, enabled)
      if (updated && !disposed.current) {
        setPlugins((current) =>
          current.map((plugin) =>
            plugin.id === pluginId ? { ...plugin, enabled: updated.enabled } : plugin,
          ),
        )
      }
    } catch {
      notify(t('plugins.toggleFailed'), { dismissible: true })
    } finally {
      if (!disposed.current) {
        setTogglingIds((current) => {
          const next = new Set(current)
          next.delete(pluginId)
          return next
        })
      }
    }
  }

  function closeRemoval() {
    // 出场补间结束前保留插件名。
    setRemoval((current) => current && { ...current, open: false })
  }

  const handleUninstall = async (): Promise<void> => {
    if (!removal?.open || uninstalling || togglingIds.has(removal.plugin.id)) return
    setUninstalling(true)
    try {
      await uninstallPlugin(removal.plugin.id)
      await playDeleteMark(deleteMark.current)
      closeRemoval()
      await refresh()
    } catch {
      notify(t('plugins.uninstallFailed'), { dismissible: true })
    } finally {
      setUninstalling(false)
    }
  }

  const runInvoke = async (): Promise<void> => {
    if (!invoke) return
    try {
      const result = await invokePlugin(invoke.pluginId, invoke.exportName, invoke.argsJson)
      setInvoke((current) =>
        current ? { ...current, result: JSON.stringify(result, null, 2) } : current,
      )
    } catch (error) {
      setInvoke((current) => (current ? { ...current, result: String(error) } : current))
    }
  }

  return (
    <>
      <section className="plugins-view">
        <header className="settings-panel-heading">
          <h2>
            {t('plugins.title')}
            {listStatus === 'ready' && <span className="plugins-count">{plugins.length}</span>}
          </h2>
          <Btn variant="primary" onClick={() => void handleInstall()}>
            <Icon name="folder" size={16} />
            {t('plugins.install')}
          </Btn>
        </header>
        <div className="plugins-list">
          <table aria-label={t('plugins.title')}>
            <thead>
              <tr>
                <th scope="col">{t('plugins.name')}</th>
                <th scope="col">{t('plugins.version')}</th>
                <th scope="col">{t('plugins.grantedPermissions')}</th>
                <th scope="col" className="plugins-enabled-heading">
                  {t('plugins.enabled')}
                </th>
                <th scope="col">{t('plugins.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {listStatus !== 'ready' || plugins.length === 0 ? (
                <tr>
                  <td colSpan={5} className="plugins-status">
                    {listStatus === 'loading' ? (
                      <div role="status" aria-label={t('common.loading')}>
                        <SkeletonGroup shapes={['line', 'line', 'line']} />
                      </div>
                    ) : listStatus === 'failed' ? (
                      <span role="alert">{t('plugins.loadFailed')}</span>
                    ) : (
                      t('plugins.empty')
                    )}
                  </td>
                </tr>
              ) : (
                plugins.map((plugin) => (
                  <tr key={plugin.id}>
                    <td>
                      <strong>{plugin.name}</strong>
                      <div className="plugins-id">{plugin.id}</div>
                    </td>
                    <td className="plugins-version">{plugin.version}</td>
                    <td>
                      <div className="plugins-grants">
                        {plugin.grantedPermissions.length === 0 ? (
                          <span className="plugins-grant-none">{t('plugins.none')}</span>
                        ) : (
                          plugin.grantedPermissions.map((permission) => {
                            const labelKey = PERMISSION_LABEL_KEYS[permission]
                            return (
                              <span key={permission} className="plugins-grant-tag">
                                {labelKey ? t(labelKey) : permission}
                              </span>
                            )
                          })
                        )}
                      </div>
                    </td>
                    <td>
                      <Switch
                        label={t('plugins.enabledFor', { name: plugin.name })}
                        checked={plugin.enabled}
                        onCheckedChange={(enabled) => void handleSetEnabled(plugin.id, enabled)}
                        disabled={togglingIds.has(plugin.id)}
                      />
                    </td>
                    <td>
                      <div className="plugins-actions" role="group" aria-label={plugin.name}>
                        <IconButton
                          icon="terminal-2"
                          tooltipSide="top"
                          label={t('plugins.invoke')}
                          disabled={!plugin.enabled || togglingIds.has(plugin.id)}
                          onClick={(event) => {
                            invokeTrigger.current = event.currentTarget
                            setInvoke({
                              pluginId: plugin.id,
                              exportName: 'on_command',
                              argsJson: '{}',
                              result: '',
                            })
                          }}
                        />
                        <IconButton
                          icon="trash"
                          tooltipSide="top"
                          label={t('plugins.uninstall')}
                          danger
                          disabled={togglingIds.has(plugin.id)}
                          onClick={(event) => {
                            uninstallTrigger.current = event.currentTarget
                            setRemoval({ plugin, open: true })
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {preview && (
        <PluginInstallDialog
          actionMarkRef={installMark}
          preview={preview}
          busy={busy}
          onConfirm={(granted) => void handleConfirm(granted)}
          onReject={() => void handleReject()}
        />
      )}

      <ModalDialog
        compact
        open={!!removal?.open}
        symbol={<DeleteMark ref={deleteMark} />}
        tone="danger"
        title={t('plugins.uninstallTitle')}
        width={400}
        returnFocusRef={uninstallTrigger}
        onClose={() => {
          if (!uninstalling) closeRemoval()
        }}
        footer={
          <>
            <Btn data-dialog-cancel disabled={uninstalling} onClick={closeRemoval}>
              {t('common.cancel')}
            </Btn>
            <Btn
              variant="danger"
              disabled={!removal?.open || uninstalling}
              aria-busy={uninstalling}
              onClick={() => void handleUninstall()}
            >
              {t('plugins.uninstall')}
            </Btn>
          </>
        }
      >
        <p>{t('plugins.confirmUninstall', { name: removal?.plugin.name ?? '' })}</p>
      </ModalDialog>

      {invoke && (
        <ModalDialog
          open
          title={t('plugins.invokeTitle')}
          icon="terminal-2"
          returnFocusRef={invokeTrigger}
          width={520}
          onClose={() => setInvoke(null)}
          footer={
            <>
              <Btn onClick={() => setInvoke(null)}>{t('plugins.close')}</Btn>
              <Btn variant="primary" onClick={() => void runInvoke()}>
                {t('plugins.invokeRun')}
              </Btn>
            </>
          }
        >
          <div className="plugins-invoke-form">
            <label className="plugins-invoke-field">
              <span>{t('plugins.invokeExport')}</span>
              <Input
                value={invoke.exportName}
                onChange={(event) =>
                  setInvoke((current) =>
                    current ? { ...current, exportName: event.target.value } : current,
                  )
                }
              />
            </label>
            <label className="plugins-invoke-field">
              <span>{t('plugins.invokeArgs')}</span>
              <Input
                value={invoke.argsJson}
                onChange={(event) =>
                  setInvoke((current) =>
                    current ? { ...current, argsJson: event.target.value } : current,
                  )
                }
              />
            </label>
            <label className="plugins-invoke-field">
              <span>{t('plugins.invokeResult')}</span>
              <textarea className="plugins-invoke-result" readOnly value={invoke.result} />
            </label>
          </div>
        </ModalDialog>
      )}
    </>
  )
}
