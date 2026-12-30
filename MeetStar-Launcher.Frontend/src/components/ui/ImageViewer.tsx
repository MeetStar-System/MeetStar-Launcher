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
  onSelect: (index: number, step: -1 | 1) => void
  onClose: () => void
  children: ReactNode
}

/** 无框图片预览，按切换方向循环浏览，退出后将焦点交还原图。 */
export default function ImageViewer({
  open,
  origin,
  title,
  closeLabel,
  previousLabel,
  nextLabel,
  index,
  count,
  onSelect,
  onClose,
  children,
}: Props) {
  const [hidden, contentRef] = useForceMountPresence(open, 'pop', origin)
  const [dimHidden, dimRef] = useForceMountPresence(open, 'scrim')
  if (!open && hidden && dimHidden) return null
  function move(step: -1 | 1) {
    if (count > 1) onSelect((index + step + count) % count, step)
  }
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
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            origin.current?.focus({ preventScroll: true })
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            move(event.key === 'ArrowLeft' ? -1 : 1)
          }}
        >
          <Dialog.Title hidden>{title}</Dialog.Title>
          {children}
          <Btn className="image-close" aria-label={closeLabel} onClick={onClose}>
            <Icon name="x" size={20} />
          </Btn>
          {count > 1 && (
            <>
              <Btn className="image-prev" aria-label={previousLabel} onClick={() => move(-1)}>
                <Icon name="chevron-right" size={24} />
              </Btn>
              <Btn className="image-next" aria-label={nextLabel} onClick={() => move(1)}>
                <Icon name="chevron-right" size={24} />
              </Btn>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
