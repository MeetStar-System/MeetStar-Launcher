import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import * as RadixDialog from '@radix-ui/react-dialog'
import { useLocale } from '../../i18n/react'
import Icon from './Icon'

interface ModalDialogProps {
  open: boolean
  title: string
  width?: number
  onClose: () => void
  children: ReactNode
  /** 底部操作条（按钮组）；不传则不渲染 footer */
  footer?: ReactNode
}

/**
 * 对话框：遮罩 + 居中面板，内容区独立滚动，动作栏固定。
 * 焦点陷阱、Esc 关闭与焦点归还交给 radix（焦点圈定在面板内、
 * 关闭后自动回到触发元素），视觉沿用全局 .scrim/.dialog 样式。
 */
export default function ModalDialog({
  open,
  title,
  width,
  onClose,
  children,
  footer,
}: ModalDialogProps) {
  const { t } = useLocale()
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  // radix 的 onOpenChange 在 Esc 与点遮罩时都会触发；统一走调用方的 onClose
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => { if (!next) closeRef.current() }}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="scrim" />
        <RadixDialog.Content
          className="dialog"
          aria-label={title}
          style={width ? { width: `${width}px` } : undefined}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <div className="dialog-head">
            <RadixDialog.Title asChild>
              <h2>{title}</h2>
            </RadixDialog.Title>
            <RadixDialog.Close asChild>
              <button className="icon-btn" type="button" aria-label={t('common.close')}>
                <Icon name="x" size={15} />
              </button>
            </RadixDialog.Close>
          </div>

          <div className="dialog-body">{children}</div>

          {footer && <footer className="dialog-foot">{footer}</footer>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
