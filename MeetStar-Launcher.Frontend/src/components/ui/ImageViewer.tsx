import type { ReactNode, RefObject } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useForceMountPresence } from '../../motion'
import Btn from './Btn'
import Icon from './Icon'
import './ImageViewer.css'

interface Props {
  open: boolean
  origin: RefObject<HTMLButtonElement | null>
  title: string
  closeLabel: string
  previousLabel: string
  nextLabel: string
  index: number
  count: number
  ratio: number
  onSelect: (index: number) => void
  onClose: () => void
  children: ReactNode
}

/** 无框图片预览，边界处禁用对应方向，退出后将焦点交还原图。 */
export default function ImageViewer({
  open,
  origin,
  title,
  closeLabel,
  previousLabel,
  nextLabel,
  index,
  count,
  ratio,
  onSelect,
  onClose,
  children,
}: Props) {
  const [hidden, contentRef] = useForceMountPresence(open, 'pop', origin)
  const [dimHidden, dimRef] = useForceMountPresence(open, 'scrim')
  if (!open && hidden && dimHidden) return null
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal forceMount>
        <Dialog.Overlay className="scrim" ref={dimRef} hidden={dimHidden} forceMount />
        <Dialog.Content
          className="dialog image-viewer"
          forceMount
          hidden={hidden}
          ref={contentRef}
          aria-describedby={undefined}
          style={{ aspectRatio: ratio, width: `min(96vw, ${94 * ratio}vh)` }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            origin.current?.focus({ preventScroll: true })
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const target = index + (event.key === 'ArrowLeft' ? -1 : 1)
            if (target >= 0 && target < count) onSelect(target)
          }}
        >
          <Dialog.Title hidden>{title}</Dialog.Title>
          {children}
          <Btn className="image-close" aria-label={closeLabel} onClick={onClose}>
            <Icon name="x" size={20} />
          </Btn>
          {count > 1 && (
            <>
              <Btn
                className="image-prev"
                aria-label={previousLabel}
                disabled={index === 0}
                onClick={() => onSelect(index - 1)}
              >
                <Icon name="chevron-right" size={24} />
              </Btn>
              <Btn
                className="image-next"
                aria-label={nextLabel}
                disabled={index === count - 1}
                onClick={() => onSelect(index + 1)}
              >
                <Icon name="chevron-right" size={24} />
              </Btn>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
