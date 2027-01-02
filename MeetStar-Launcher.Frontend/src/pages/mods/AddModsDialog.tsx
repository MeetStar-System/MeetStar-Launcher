import { useEffect, useState } from 'react'
import { importMod, lookupWorkshop, openModPage, subscribeMod } from '../../api/mods'
import Btn from '../../components/ui/Btn'
import Icon from '../../components/ui/Icon'
import IconButton from '../../components/ui/IconButton'
import Input from '../../components/ui/Input'
import ModalDialog from '../../components/ui/ModalDialog'
import { notify } from '../../components/ui/toast'
import { useLocale } from '../../i18n/react'
import { modDisplayName } from '../../i18n/modNames'
import { workshopItemId } from './workshopItemId'
import './AddModsDialog.css'

interface Props {
  game: string
  cities?: boolean
  canSubscribe: boolean
  locked: boolean
  open: boolean
  onClose: () => void
  errorMessage: (error: unknown) => string
  /** 安装成功后由页面重新读取宿主清单。 */
  onImported: () => void | Promise<void>
  onSubscribed?: (ids: string[]) => void
  /** 主页面提供：关闭对话框并切到创意工坊页签。 */
  onBrowseWorkshop?: () => void
  /** 编辑器提供：把查询到的条目加入草稿。 */
  onAddReference?: (id: string) => void
  referenceExists?: (id: string) => boolean
  subscribedIds?: ReadonlySet<string>
  /** 预检缺失的本地模组时带入标识。 */
  initialLocalName?: string
  /** 关闭后归还焦点的触发按钮。 */
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>
}

/** 纯数字平台编号；工坊链接另由 workshopItemId 解析。 */
function platformId(value: string): string {
  const trimmed = value.trim()
  return /^[1-9][0-9]{0,19}$/.test(trimmed) && BigInt(trimmed) <= 18446744073709551615n
    ? trimmed
    : ''
}

/** 安装模组只有两条路径：创意工坊订阅与本地导入。对话框不展示数据目录路径。 */
export default function AddModsDialog({
  game,
  cities = false,
  canSubscribe,
  locked,
  open,
  onClose,
  errorMessage,
  onImported,
  onSubscribed,
  onBrowseWorkshop,
  onAddReference,
  referenceExists,
  subscribedIds,
  initialLocalName = '',
  returnFocusRef,
}: Props) {
  const { t, locale } = useLocale()
  const [localName, setLocalName] = useState(initialLocalName)
  const [paradoxInput, setParadoxInput] = useState('')
  const [input, setInput] = useState('')
  const [item, setItem] = useState<{ id: string; title: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (open) {
      setLocalName(initialLocalName)
      setError('')
    }
  }, [open, initialLocalName])
  const id = workshopItemId(input)
  const paradoxId = platformId(paradoxInput)
  const disabled = locked || busy
  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  function install(sourceType: 'folder' | 'zip', itemId?: string) {
    void perform(async () => {
      const installed = await importMod(
        game,
        sourceType,
        itemId ? undefined : localName.trim() || undefined,
        itemId,
      )
      if (installed) {
        await onImported()
        notify(t('mods.imported'))
      }
    })
  }
  const subscribed = item ? subscribedIds?.has(item.id) : false
  return (
    <ModalDialog
      open={open}
      title={t('mods.addMods')}
      icon="plus"
      width={520}
      returnFocusRef={returnFocusRef}
      onClose={() => {
        if (!busy) onClose()
      }}
    >
      <div className="add-mods">
        <section className="add-mods-path">
          <h3>
            <Icon name="brand-steam" size={16} />
            {t('mods.workshopPath')}
          </h3>
          {onBrowseWorkshop && (
            <Btn
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                onClose()
                onBrowseWorkshop()
              }}
            >
              <Icon name="search" size={15} />
              {t('mods.browseWorkshop')}
            </Btn>
          )}
          <form
            className="add-mods-row"
            onSubmit={(event) => {
              event.preventDefault()
              if (id && !disabled) void perform(async () => setItem(await lookupWorkshop(game, id)))
            }}
          >
            <Input
              aria-label={t('mods.workshopInput')}
              placeholder={t('mods.workshopInput')}
              value={input}
              maxLength={2048}
              disabled={disabled}
              onChange={(event) => {
                setInput(event.target.value)
                setItem(null)
              }}
            />
            <Btn type="submit" disabled={disabled || !id}>
              {t('mods.lookup')}
            </Btn>
          </form>
          {!canSubscribe && <p className="add-mods-hint">{t('mods.workshopExternal')}</p>}
          {item && (
            <div className="add-mods-row add-mods-result">
              <strong title={item.title}>
                {modDisplayName('steam:' + item.id, item.title, locale)}
              </strong>
              {canSubscribe &&
                (subscribed ? (
                  <Btn size="sm" disabled>
                    <Icon name="check" size={14} />
                    {t('mods.subscribed')}
                  </Btn>
                ) : (
                  <Btn
                    size="sm"
                    variant="primary"
                    disabled={disabled}
                    onClick={() =>
                      void perform(async () => {
                        const ids = await subscribeMod(game, item.id)
                        onSubscribed?.(ids)
                        notify(t('mods.subscribedNotice'))
                      })
                    }
                  >
                    <Icon name="download" size={14} />
                    {t('mods.subscribe')}
                  </Btn>
                ))}
              {onAddReference && (
                <Btn
                  size="sm"
                  disabled={disabled || referenceExists?.('steam:' + item.id)}
                  onClick={() => onAddReference('steam:' + item.id)}
                >
                  {t('mods.addReference')}
                </Btn>
              )}
              <IconButton
                icon="external-link"
                tooltipSide="top"
                label={t('workshop.open')}
                disabled={disabled}
                onClick={() => void perform(() => openModPage(game, 'steam', item.id))}
              />
            </div>
          )}
          {canSubscribe && onAddReference && id && !item && (
            <Btn
              size="sm"
              disabled={disabled || referenceExists?.('steam:' + id)}
              onClick={() => onAddReference('steam:' + id)}
            >
              <Icon name="plus" size={14} />
              {t('mods.addReference')}
            </Btn>
          )}
        </section>
        <section className="add-mods-path">
          <h3>
            <Icon name="folder" size={16} />
            {t('mods.localImport')}
          </h3>
          <p className="add-mods-hint">
            {t(cities ? 'mods.citiesLocal' : 'mods.sourceHint.local')}
          </p>
          <div className="add-mods-row">
            <Input
              aria-label={t('mods.localName')}
              placeholder={t('mods.localName')}
              value={localName}
              maxLength={100}
              disabled={disabled}
              onChange={(event) => setLocalName(event.target.value)}
            />
            <Btn disabled={disabled} onClick={() => install('folder')}>
              <Icon name="folder" size={15} />
              {t('mods.importFolder')}
            </Btn>
            <Btn disabled={disabled} onClick={() => install('zip')}>
              <Icon name="file-zip" size={15} />
              {t('mods.importZip')}
            </Btn>
          </div>
          {!cities && (
            <>
              <p className="add-mods-hint">{t('mods.sourceHint.paradox')}</p>
              <div className="add-mods-row">
                <Input
                  aria-label={t('mods.onlineId')}
                  placeholder={t('mods.onlineId')}
                  value={paradoxInput}
                  maxLength={20}
                  disabled={disabled}
                  onChange={(event) => setParadoxInput(event.target.value)}
                />
                <IconButton
                  icon="external-link"
                  tooltipSide="top"
                  label={t('mods.openPage')}
                  disabled={disabled}
                  onClick={() => void perform(() => openModPage(game, 'paradox'))}
                />
                <Btn disabled={disabled || !paradoxId} onClick={() => install('folder', paradoxId)}>
                  <Icon name="folder" size={15} />
                  {t('mods.importFolder')}
                </Btn>
                <Btn disabled={disabled || !paradoxId} onClick={() => install('zip', paradoxId)}>
                  <Icon name="file-zip" size={15} />
                  {t('mods.importZip')}
                </Btn>
              </div>
              {paradoxId && onAddReference && (
                <Btn
                  size="sm"
                  disabled={disabled || referenceExists?.('paradox:' + paradoxId)}
                  onClick={() => onAddReference('paradox:' + paradoxId)}
                >
                  {t('mods.addReference')}
                </Btn>
              )}
            </>
          )}
        </section>
        {error && (
          <p role="alert" className="add-mods-error">
            {error}
          </p>
        )}
      </div>
    </ModalDialog>
  )
}
