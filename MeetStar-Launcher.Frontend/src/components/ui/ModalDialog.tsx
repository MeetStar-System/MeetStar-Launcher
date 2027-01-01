import { useCallback, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import * as RadixDialog from '@radix-ui/react-dialog'
import { useLocale } from '../../i18n/react'
import { useForceMountPresence } from '../../motion'
import Icon from './Icon'
import DeleteMark from './DeleteMark'
import './ModalDialog.css'

interface ModalDialogProps {
  open: boolean
  title: string
  icon?: string
  symbol?: ReactNode
  deleteMarkRef?: React.RefObject<SVGSVGElement | null>
  actionMarkRef?: React.Ref<HTMLSpanElement>
  tone?: 'default' | 'danger'
  returnFocusRef?: React.RefObject<HTMLElement | null>
  compact?: boolean
  width?: number
  originRef?: React.RefObject<HTMLElement | null>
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
 * 出场期间由 forceMount 保留 Portal；出场结束后卸载，避免隐藏的遮罩继续拦截背景滚轮。
 */
export default function ModalDialog({
  open,
  title,
  icon = 'info-circle',
  symbol,
  deleteMarkRef,
  actionMarkRef,
  tone = 'default',
  returnFocusRef,
  compact = false,
  width,
  originRef,
  onClose,
  children,
  footer,
}: ModalDialogProps) {
  const { t } = useLocale()
  const focusRef = returnFocusRef ?? originRef
  const mark =
    deleteMarkRef || icon === 'trash' ? (
      <DeleteMark ref={deleteMarkRef ?? null} />
    ) : (
      (symbol ?? <Icon name={icon} size={compact ? 26 : 20} />)
    )
  // 不在渲染期写 ref（react-hooks/refs）：useRef 初值已是最新 onClose，后续由 effect 跟进
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  const [contentHidden, contentRef] = useForceMountPresence(
    open,
    'dialog',
    originRef ?? returnFocusRef,
  )
  const [overlayHidden, overlayRef] = useForceMountPresence(open, 'scrim')

  const attachContent = useCallback(
    (element: HTMLDivElement | null) => {
      if (open && actionMarkRef && element) {
        // 快速重开时 Portal 可能仍在出场，清除上一次操作留下的补间。
        const layers = element.querySelectorAll('[data-action-icon], [data-action-done]')
        layers.forEach((layer) =>
          layer.getAnimations?.().forEach((animation) => animation.cancel()),
        )
      }
      return contentRef(element)
    },
    [open, actionMarkRef, contentRef],
  )

  if (!open && contentHidden && overlayHidden) return null

  return (
    <RadixDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) closeRef.current()
      }}
    >
      {/* Portal 必须一起 forceMount：radix 在 Portal 层用 Presence 包住整棵子树，
          open=false 时若不 forceMount，Overlay 与 Content 的 forceMount 根本没机会生效 */}
      <RadixDialog.Portal forceMount>
        <RadixDialog.Overlay className="scrim" forceMount ref={overlayRef} hidden={overlayHidden} />
        <RadixDialog.Content
          className="dialog"
          data-compact={compact || undefined}
          data-tone={tone}
          onOpenAutoFocus={(event) => {
            const target = event.currentTarget
            if (!(target instanceof HTMLElement)) return
            const initial =
              target.querySelector<HTMLElement>('[data-dialog-cancel]:enabled') ??
              target.querySelector<HTMLElement>(
                '.dialog-body button[aria-pressed="true"]:enabled, .dialog-body input:not([type="hidden"]):enabled, .dialog-body textarea:enabled, .dialog-foot .btn-primary:enabled',
              )
            if (initial) {
              event.preventDefault()
              // 调色板展开时正文暂时 inert，先把键盘焦点移入弹窗。
              const destination = initial.closest('[inert]') ? target : initial
              destination.focus({ preventScroll: true })
            }
          }}
          forceMount
          ref={attachContent}
          hidden={contentHidden}
          aria-label={title}
          style={width && !compact ? { width: `${width}px` } : undefined}
          onCloseAutoFocus={(event) => {
            // 受控弹窗没有 Radix Trigger，返回发起操作的按钮。
            if (focusRef?.current?.isConnected) {
              event.preventDefault()
              focusRef.current.focus({ preventScroll: true })
            }
          }}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <div className="dialog-head">
            <span ref={actionMarkRef} className="dialog-symbol" aria-hidden="true">
              {actionMarkRef ? (
                <>
                  <span data-action-icon style={{ gridArea: '1 / 1', display: 'grid' }}>
                    {mark}
                  </span>
                  <span data-action-done style={{ gridArea: '1 / 1', display: 'grid', opacity: 0 }}>
                    <Icon name="check" size={20} />
                  </span>
                </>
              ) : (
                mark
              )}
            </span>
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
