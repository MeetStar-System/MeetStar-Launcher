/**
 * 插件安装确认对话框。
 *
 * 展示预览里的插件信息、订阅主题与依赖解析结果，逐项列出权限并默认全部勾选；
 * 用户取消某项即拒绝授予该能力。所有文案走 `plugins.*` 语言包。
 */
import { useState } from 'react'
import { useLocale } from '../i18n/react'
import { PERMISSION_LABEL_KEYS, type InstallPreview } from '../api/plugins'
import Btn from './ui/Btn'
import ModalDialog from './ui/ModalDialog'
import Switch from './ui/Switch'
import './PluginInstallDialog.css'

interface PluginInstallDialogProps {
  /** 宿主返回的安装预览 */
  preview: InstallPreview
  actionMarkRef?: React.Ref<HTMLSpanElement>
  /** 用户同意安装：参数是勾选的权限项数组 */
  onConfirm: (granted: string[]) => void
  /** 用户拒绝安装 */
  onReject: () => void
  /** 确认请求进行中：禁用操作避免重复提交 */
  busy?: boolean
}

/** 一条 id 清单：空列表显示「无」。 */
function idList(ids: string[], emptyLabel: string): string {
  return ids.length === 0 ? emptyLabel : ids.join('、')
}

export default function PluginInstallDialog({
  preview,
  actionMarkRef,
  onConfirm,
  onReject,
  busy = false,
}: PluginInstallDialogProps) {
  const { t } = useLocale()
  const [granted, setGranted] = useState<string[]>(() => [...preview.permissions])

  const togglePermission = (permission: string, checked: boolean): void => {
    setGranted((current) =>
      checked ? [...current, permission] : current.filter((item) => item !== permission),
    )
  }

  return (
    <ModalDialog
      open
      title={t('plugins.installConfirmTitle')}
      icon="puzzle"
      actionMarkRef={actionMarkRef}
      width={560}
      onClose={() => {
        if (!busy) onReject()
      }}
      footer={
        <>
          <span className="spacer" />
          <Btn data-dialog-cancel disabled={busy} onClick={onReject}>
            {t('plugins.reject')}
          </Btn>
          <Btn variant="primary" disabled={busy} onClick={() => onConfirm([...granted])}>
            {busy ? t('plugins.confirming') : t('plugins.agree')}
          </Btn>
        </>
      }
    >
      <div className="plugin-install-meta">
        <div className="plugin-install-row">
          <span className="plugin-install-label">{t('plugins.name')}</span>
          <span className="plugin-install-value">{preview.name}</span>
        </div>
        <div className="plugin-install-row">
          <span className="plugin-install-label">{t('plugins.id')}</span>
          <span className="plugin-install-value plugin-install-mono">{preview.id}</span>
        </div>
        <div className="plugin-install-row">
          <span className="plugin-install-label">{t('plugins.version')}</span>
          <span className="plugin-install-value plugin-install-mono">{preview.version}</span>
        </div>
      </div>

      <section className="plugin-install-block">
        <h3 className="plugin-install-block-title">{t('plugins.permissionsTitle')}</h3>
        <p className="plugin-install-hint">{t('plugins.permissionsHint')}</p>
        <div className="plugin-perm-list">
          {preview.permissions.map((permission) => {
            const labelKey = PERMISSION_LABEL_KEYS[permission]
            return (
              <label key={permission} className="plugin-perm-row">
                <span className="plugin-perm-text">
                  <span className="plugin-perm-name">{labelKey ? t(labelKey) : permission}</span>
                  <span className="plugin-perm-desc">
                    {labelKey ? t(`${labelKey}Desc`) : permission}
                  </span>
                </span>
                <Switch
                  label={labelKey ? t(labelKey) : permission}
                  checked={granted.includes(permission)}
                  onCheckedChange={(checked) => togglePermission(permission, checked)}
                  disabled={busy}
                />
              </label>
            )
          })}
        </div>
      </section>

      <section className="plugin-install-block">
        <h3 className="plugin-install-block-title">{t('plugins.subscribesTitle')}</h3>
        <p className="plugin-install-hint">{t('plugins.subscribesHint')}</p>
        <div className="plugin-install-dep">
          <span className="plugin-install-label">{t('plugins.subscribesTitle')}</span>
          <span className="plugin-install-value plugin-install-mono">
            {idList(preview.subscribes, t('plugins.none'))}
          </span>
        </div>
      </section>

      <section className="plugin-install-block">
        <h3 className="plugin-install-block-title">{t('plugins.dependenciesTitle')}</h3>
        <div className="plugin-install-dep">
          <span className="plugin-install-label">{t('plugins.resolvedOrder')}</span>
          <span className="plugin-install-value plugin-install-mono">
            {idList(preview.resolvedOrder, t('plugins.none'))}
          </span>
        </div>
        <div className="plugin-install-dep">
          <span className="plugin-install-label">{t('plugins.missingRequired')}</span>
          <span className="plugin-install-value plugin-install-mono">
            {idList(preview.missingRequired, t('plugins.none'))}
          </span>
        </div>
        <div className="plugin-install-dep">
          <span className="plugin-install-label">{t('plugins.skippedOptional')}</span>
          <span className="plugin-install-value plugin-install-mono">
            {idList(preview.skippedOptional, t('plugins.none'))}
          </span>
        </div>
      </section>
    </ModalDialog>
  )
}
