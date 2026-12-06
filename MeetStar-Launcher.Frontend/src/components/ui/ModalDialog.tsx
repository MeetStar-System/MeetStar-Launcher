import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import * as RadixDialog from '@radix-ui/react-dialog'
import { useLocale } from '../../i18n/react'
import { useForceMountPresence } from '../../motion'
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
 *
 * 入场与出场由 GSAP 编排：radix forceMount 让面板在关闭后仍挂载，
 * 可见性由 hidden 属性派生（关闭补间结束才置 true），
 * 不用 data-closed 命令式属性——React 重渲染会把字面量属性写回去，出场补间期间又会被清掉。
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
  // radix 的 onOpenChange 在 Esc 与点遮罩时都会触发；统一走调用方的 onClose。
  // 不在渲染期写 ref（react-hooks/refs）：useRef 初值已是最新 onClose，后续由 effect 跟进
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  const [contentHidden, contentRef] = useForceMountPresence(open, 'pop')
  const [overlayHidden, overlayRef] = useForceMountPresence(open, 'scrim')

  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => { if (!next) closeRef.current() }}>
      {/* Portal 必须一起 forceMount：radix 在 Portal 层用 Presence 包住整棵子树，
          open=false 时若不 forceMount，Overlay 与 Content 的 forceMount 根本没机会生效 */}
      <RadixDialog.Portal forceMount>
        <RadixDialog.Overlay className="scrim" forceMount ref={overlayRef} hidden={overlayHidden} />
        <RadixDialog.Content
          className="dialog"
          forceMount
          ref={contentRef}
          hidden={contentHidden}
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
