/**
 * 插件管理面板。
 *
 * 挂载时拉一次已安装列表；安装走「挑包 → 预览 → 对话框确认 → 刷新」链路，
 * 拒绝时让宿主清理暂存。系统文件关联带来的路径走「取快照 → 预览 → 回执」队列，
 * 第二实例推送的事件同样并入这条链路。列表每行提供卸载与调用导出函数。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/react'
import {
  completePendingPluginPath,
  confirmPluginInstall,
  invokePlugin,
  listPlugins,
  PERMISSION_LABEL_KEYS,
  pickPluginPackage,
  preparePluginInstall,
  rejectPluginInstall,
  takePendingPluginPaths,
  uninstallPlugin,
  type InstallPreview,
  type InstalledPlugin,
} from '../api/plugins'
import { notify } from './ui/toast'
import { BUS_TOPICS, onPluginEvent, onPluginOpenRequested, type UnlistenFn } from '../api/bus'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import Input from './ui/Input'
import ModalDialog from './ui/ModalDialog'
import PluginInstallDialog from './PluginInstallDialog'
import './css/PluginsView.css'

interface PluginsViewProps {
  /** 关闭面板 */
  onClose: () => void
}

/** 调用导出函数的结果展示形状。 */
interface InvokeState {
  pluginId: string
  exportName: string
  argsJson: string
  result: string
}

export default function PluginsView({ onClose }: PluginsViewProps) {
  const { t } = useLocale()
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [preview, setPreview] = useState<InstallPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [invoke, setInvoke] = useState<InvokeState | null>(null)
  const disposed = useRef(false)
  /** 正在处理的文件关联路径：预览对话框关闭前挡住重复入队。 */
  const openBusy = useRef(false)
  /** 当前预览对应的包路径与来源，供确认或拒绝后回执队列。 */
  const installPath = useRef<string | null>(null)
  const previewFromQueue = useRef(false)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await listPlugins()
      if (!disposed.current) setPlugins(next)
    } catch {
      notify(t('plugins.loadFailed'), { dismissible: true })
    }
  }, [t])

  /** 预览一个插件包路径；成功打开对话框后由确认或拒绝回执队列。 */
  const openPackage = useCallback(
    async (packagePath: string, fromQueue: boolean): Promise<void> => {
      if (openBusy.current) return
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
        if (disposed.current) return
        await openPackage(path, true)
      }
    } catch {
      notify(t('plugins.installFailed'), { dismissible: true })
    }
  }, [openPackage, t])

  useEffect(() => {
    disposed.current = false
    void refresh()
    const unlisteners: UnlistenFn[] = []
    // 宿主安装、卸载与运行失败都刷新列表；浏览器预览降级为空订阅。
    void Promise.all(
      [BUS_TOPICS.PLUGIN_INSTALLED, BUS_TOPICS.PLUGIN_UNINSTALLED, BUS_TOPICS.PLUGIN_FAILED].map(
        (topic) =>
          onPluginEvent(topic, () => {
            if (!disposed.current) void refresh()
          }),
      ),
    ).then((items) => {
      // 组件可能在订阅建立前就卸载；此时立刻取消，避免泄漏监听。
      if (disposed.current) {
        items.forEach((stop) => stop())
      } else {
        unlisteners.push(...items)
      }
    })
    // 第二实例双击文件关联：宿主推 `plugin.openRequested`（传输名 `plugin-open-requested`）。
    // 面板已开着时由这条接住；面板没开时由 App 的同类订阅弹出面板、挂载时再 drain 队列。
    let openUnlisten: UnlistenFn | null = null
    void onPluginOpenRequested((payload) => {
      if (disposed.current) return
      for (const path of payload.paths ?? []) {
        void openPackage(path, true)
      }
    }).then((stop) => {
      if (disposed.current) stop()
      else openUnlisten = stop
    })
    void drainPending()
    return () => {
      disposed.current = true
      unlisteners.forEach((stop) => stop())
      openUnlisten?.()
    }
  }, [drainPending, openPackage, refresh])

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
    try {
      await confirmPluginInstall(granted)
      if (!disposed.current) setPreview(null)
      if (fromQueue && installPath.current) {
        await completePendingPluginPath(installPath.current).catch(() => undefined)
      }
      await refresh()
    } catch {
      notify(t('plugins.installFailed'), { dismissible: true })
    } finally {
      if (!disposed.current) setBusy(false)
    }
  }

  const handleReject = (): void => {
    const path = installPath.current
    setPreview(null)
    void rejectPluginInstall().catch(() =>
      notify(t('plugins.installFailed'), { dismissible: true }),
    )
    if (previewFromQueue.current && path) {
      void completePendingPluginPath(path).catch(() => undefined)
    }
  }

  const handleUninstall = async (pluginId: string): Promise<void> => {
    try {
      await uninstallPlugin(pluginId)
      await refresh()
    } catch {
      notify(t('plugins.uninstallFailed'), { dismissible: true })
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
      <ModalDialog
        open
        title={t('plugins.title')}
        width={640}
        onClose={onClose}
        footer={
          <>
            <span className="spacer" />
            <Btn variant="primary" onClick={() => void handleInstall()}>
              <Icon name="folder" size={13} />
              {t('plugins.install')}
            </Btn>
            <Btn variant="ghost" onClick={onClose}>
              {t('plugins.close')}
            </Btn>
          </>
        }
      >
        <p className="plugins-hint">{t('plugins.installHint')}</p>

        {plugins.length === 0 ? (
          <p className="plugins-empty">{t('plugins.empty')}</p>
        ) : (
          <div className="plugins-list">
            {plugins.map((plugin) => (
              <div key={plugin.id} className="plugins-card">
                <div className="plugins-card-head">
                  <span className="plugins-name">{plugin.name}</span>
                  <span className="plugins-version plugins-mono">{plugin.version}</span>
                  <span className="spacer" />
                  <Btn
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setInvoke({
                        pluginId: plugin.id,
                        exportName: 'on_command',
                        argsJson: '{}',
                        result: '',
                      })
                    }
                  >
                    {t('plugins.invoke')}
                  </Btn>
                  <Btn variant="danger" size="sm" onClick={() => void handleUninstall(plugin.id)}>
                    {t('plugins.uninstall')}
                  </Btn>
                </div>
                <div className="plugins-id plugins-mono">{plugin.id}</div>
                <div className="plugins-grants">
                  <span className="plugins-grants-label">{t('plugins.grantedPermissions')}</span>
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
              </div>
            ))}
          </div>
        )}
      </ModalDialog>

      {preview && (
        <PluginInstallDialog
          preview={preview}
          busy={busy}
          onConfirm={(granted) => void handleConfirm(granted)}
          onReject={handleReject}
        />
      )}

      {invoke && (
        <ModalDialog
          open
          title={t('plugins.invokeTitle')}
          width={520}
          onClose={() => setInvoke(null)}
          footer={
            <>
              <span className="spacer" />
              <Btn variant="primary" onClick={() => void runInvoke()}>
                {t('plugins.invokeRun')}
              </Btn>
              <Btn variant="ghost" onClick={() => setInvoke(null)}>
                {t('plugins.close')}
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
