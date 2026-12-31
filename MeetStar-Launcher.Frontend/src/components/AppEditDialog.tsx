import { useState } from 'react'
import { useLocale } from '../i18n/react'
import { pickExecutable, pickFolder, pickImage } from '../api/bridge'
import Input from './ui/Input'
import Btn from './ui/Btn'
import Icon from './ui/Icon'
import ModalDialog from './ui/ModalDialog'
import type { LauncherApp } from '../types'
import './AppEditDialog.css'

interface AppEditDialogProps {
  visible: boolean
  actionMarkRef?: React.Ref<HTMLSpanElement>
  app: LauncherApp | null
  takenNames: string[]
  saving: boolean
  onClose: () => void
  onSave: (app: LauncherApp) => void
  onDelete: (name: string) => void
}

interface FormState {
  name: string
  executablePath: string
  arguments: string
  workingDirectory: string
  iconPath: string
}

function formForApp(app: LauncherApp | null): FormState {
  return {
    name: app?.name ?? '',
    executablePath: app?.executablePath ?? '',
    arguments: app?.arguments ?? '',
    workingDirectory: app?.workingDirectory ?? '',
    iconPath: app?.iconPath ?? '',
  }
}

export default function AppEditDialog({
  visible,
  actionMarkRef,
  app,
  takenNames,
  saving,
  onClose,
  onSave,
  onDelete,
}: AppEditDialogProps) {
  const { t } = useLocale()
  const [source, setSource] = useState({ visible, app })
  const [form, setForm] = useState(() => formForApp(app))
  const [showMore, setShowMore] = useState(
    Boolean(form.arguments || form.workingDirectory || form.iconPath),
  )

  if (source.visible !== visible || source.app !== app) {
    setSource({ visible, app })
    // 出场动画期间保留输入，重开时从当前条目重新填表。
    if (visible) {
      const next = formForApp(app)
      setForm(next)
      setShowMore(Boolean(next.arguments || next.workingDirectory || next.iconPath))
    }
  }

  const isNew = app === null
  const name = form.name.trim()

  const nameError =
    name !== '' && name !== app?.name && takenNames.includes(name) ? t('editor.nameTaken') : ''

  const canSave = !saving && name !== '' && form.executablePath.trim() !== '' && nameError === ''

  const iconPreview = form.iconPath?.trim() ?? ''

  function patch(partial: Partial<FormState>) {
    setForm((current) => ({ ...current, ...partial }))
  }

  function save() {
    if (!canSave) return
    onSave({
      ...form,
      name,
      executablePath: form.executablePath.trim(),
      arguments: form.arguments?.trim() || null,
      workingDirectory: form.workingDirectory?.trim() || null,
      iconPath: form.iconPath?.trim() || null,
    })
  }

  async function browseExecutable() {
    const path = await pickExecutable()
    if (path) patch({ executablePath: path })
  }

  async function browseFolder() {
    const path = await pickFolder()
    if (path) patch({ workingDirectory: path })
  }

  async function browseImage() {
    const path = await pickImage()
    if (path) patch({ iconPath: path })
  }

  return (
    <ModalDialog
      open={visible}
      icon="pencil"
      actionMarkRef={actionMarkRef}
      title={isNew ? t('editor.addTitle') : t('editor.editTitle')}
      width={460}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <Btn
              variant="danger"
              disabled={saving}
              onClick={() => onDelete(app?.name ?? form.name)}
            >
              {t('editor.remove')}
            </Btn>
          )}
          <span className="spacer" />
          <Btn disabled={saving} onClick={onClose}>
            {t('common.cancel')}
          </Btn>
          <Btn variant="primary" disabled={!canSave} aria-busy={saving} onClick={save}>
            {t('common.save')}
          </Btn>
        </>
      }
    >
      <div
        className="form"
        onKeyDown={(event) => {
          // 只在输入框里回车才提交，避免在「浏览」按钮上回车误触发
          if (event.key !== 'Enter') return
          if ((event.target as HTMLElement).tagName !== 'INPUT') return
          event.preventDefault()
          save()
        }}
      >
        <div className="field">
          <label className="field-label" htmlFor="app-name">
            {t('editor.name')}
          </label>
          <Input
            id="app-name"
            value={form.name}
            onChange={(event) => patch({ name: event.target.value })}
            placeholder={t('editor.namePlaceholder')}
            invalid={nameError !== ''}
            autoFocus
          />
          {nameError && <span className="field-error">{nameError}</span>}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="app-exe">
            {t('editor.executable')}
          </label>
          <div className="field-row">
            <Input
              id="app-exe"
              className="grow"
              value={form.executablePath}
              onChange={(event) => patch({ executablePath: event.target.value })}
              placeholder={t('editor.executablePlaceholder')}
            />
            <Btn onClick={() => void browseExecutable()}>{t('editor.browse')}</Btn>
          </div>
        </div>

        <button
          type="button"
          className="disclosure"
          aria-expanded={showMore}
          onClick={() => setShowMore((value) => !value)}
        >
          <Icon name="chevron-right" size={12} />
          <span>{t('editor.moreOptions')}</span>
          {!showMore && <span className="disclosure-note">{t('editor.moreOptionsHint')}</span>}
        </button>

        {showMore && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="app-args">
                {t('editor.arguments')}
              </label>
              <Input
                id="app-args"
                value={form.arguments}
                onChange={(event) => patch({ arguments: event.target.value })}
                placeholder={t('editor.argumentsPlaceholder')}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="app-cwd">
                {t('editor.workingDirectory')}
              </label>
              <div className="field-row">
                <Input
                  id="app-cwd"
                  className="grow"
                  value={form.workingDirectory}
                  onChange={(event) => patch({ workingDirectory: event.target.value })}
                  placeholder={t('editor.workingDirectoryPlaceholder')}
                />
                <Btn onClick={() => void browseFolder()}>{t('editor.browse')}</Btn>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="app-icon">
                {t('editor.icon')}
              </label>
              <div className="field-row">
                <span className="icon-preview">
                  {iconPreview ? (
                    <img src={iconPreview} alt="" />
                  ) : (
                    <Icon name="device-gamepad-2" size={18} />
                  )}
                </span>
                <Input
                  id="app-icon"
                  className="grow"
                  value={form.iconPath}
                  onChange={(event) => patch({ iconPath: event.target.value })}
                  placeholder={t('editor.iconPlaceholder')}
                />
                <Btn onClick={() => void browseImage()}>{t('editor.browse')}</Btn>
              </div>
              <span className="field-hint">{t('editor.iconHint')}</span>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  )
}
