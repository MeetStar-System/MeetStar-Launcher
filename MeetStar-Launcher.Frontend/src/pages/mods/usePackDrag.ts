import { useLayoutEffect, useState, useRef, type PointerEvent } from 'react'
import './packDrag.css'

/** 目标位置是原列表中的插入间隙。返回原引用表示不修改草稿。 */
export function dropMod(
  ids: string[],
  id: string,
  selected: boolean,
  slot: number,
  sortable: boolean,
): string[] {
  const old = ids.indexOf(id)
  if (!selected) return old < 0 ? ids : ids.filter((item) => item !== id)
  if (old >= 0 && !sortable) return ids
  const index = sortable ? slot - Number(old >= 0 && old < slot) : ids.length
  if (old === index) return ids
  const next = ids.filter((item) => item !== id)
  next.splice(index, 0, id)
  return next
}

/** 按源列顺序插入，原列表的插入间隙要扣除之前被移走的项。 */
export function dropGroup(
  ids: string[],
  moving: string[],
  selected: boolean,
  slot: number,
  sortable: boolean,
  limit: number,
): string[] {
  const items = [...new Set(moving)]
  if (items.length === 1 && (ids.length < limit || ids.includes(items[0]) || !selected))
    return dropMod(ids, items[0], selected, slot, sortable)
  const group = new Set(items)
  if (selected && !sortable && ids.some((id) => group.has(id))) return ids
  const next = ids.filter((id) => !group.has(id))
  if (selected) {
    if (next.length + items.length > limit) return ids
    const at = sortable ? ids.slice(0, slot).filter((id) => !group.has(id)).length : next.length
    next.splice(at, 0, ...items)
  }
  return next.length === ids.length && next.every((id, i) => ids[i] === id) ? ids : next
}

/** 两列只接受当前编辑器内部的指针拖动，放手前不修改草稿。 */
export function usePackDrag(
  ids: string[],
  disabled: boolean,
  sortable: boolean,
  change: (ids: string[]) => void,
  available: string[],
  scope: string,
  limit = Infinity,
) {
  const [selection, setSelection] = useState({ scope, side: false, keys: [] as string[] })
  const order = selection.side ? ids : available
  const keys = new Set(selection.keys)
  const marked = disabled || scope !== selection.scope ? [] : order.filter((id) => keys.has(id))
  if (marked.length !== selection.keys.length) setSelection({ ...selection, keys: marked })
  const chosen = new Set(marked)
  function check(id: string, allowed = true) {
    const side = ids.includes(id)
    return {
      checked: chosen.has(id),
      disabled: disabled || !allowed,
      onChange: () => {
        const next = side === selection.side ? marked : []
        setSelection({
          scope,
          side,
          keys: chosen.has(id) ? next.filter((key) => key !== id) : [...next, id],
        })
      },
    }
  }
  const cleanup = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => cleanup.current?.(), [ids, disabled, sortable, scope])
  function row(id: string, allowed = true) {
    const enabled = allowed && !disabled
    return {
      'data-layout-key': id,
      'data-pack-marked': chosen.has(id) || undefined,
      'data-pack-drag': enabled || undefined,
      onDragStart: (event: React.DragEvent) => event.preventDefault(),
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (
          !enabled ||
          event.button !== 0 ||
          !event.isPrimary ||
          event.pointerType === 'touch' ||
          (event.target as Element).closest('button,a,input,[role="button"]')
        )
          return
        const moving = chosen.has(id) ? marked : [id]
        const source = event.currentTarget
        const root = source.closest<HTMLElement>('[data-pack-editor]')
        if (!root) return
        cleanup.current?.()
        const { clientX: x, clientY: y, pointerId } = event
        let preview: HTMLElement | undefined,
          marker: HTMLElement | null = null
        let frame = 0
        let px = x,
          py = y
        const controller = new AbortController()
        const options = { signal: controller.signal }
        function clear() {
          if (marker) delete marker.dataset.packDrop
          marker = null
        }
        function stop() {
          controller.abort()
          cancelAnimationFrame(frame)
          clear()
          preview?.remove()
          delete source.dataset.moving
          if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId)
          cleanup.current = null
        }
        function target() {
          clear()
          const hit = document.elementFromPoint(px, py)
          const zone = hit?.closest<HTMLElement>('[data-pack-zone]')
          if (!zone || zone.closest('[data-pack-editor]') !== root) return
          const selected = zone.dataset.packZone === 'selected'
          if ((!selected && !ids.includes(id)) || (selected && !sortable && ids.includes(id)))
            return
          let slot = ids.length
          marker = zone
          let edge = 'zone'
          if (selected && sortable) {
            const items = Array.from(zone.querySelectorAll<HTMLElement>('[data-layout-key]'))
            const before = items.findIndex((item) => {
              const box = item.getBoundingClientRect()
              return py < box.top + box.height / 2
            })
            if (before >= 0) {
              slot = before
              marker = items[before]
              edge = 'before'
            } else if (items.length) {
              marker = items[items.length - 1]
              edge = 'after'
            }
          }
          marker.dataset.packDrop = edge
          return { selected, slot }
        }
        function tick() {
          const hit = document.elementFromPoint(px, py)
          const area = hit?.closest<HTMLElement>('.author-scroll,.mods-catalog')
          if (area && root!.contains(area)) {
            const rect = area.getBoundingClientRect()
            const speed = py < rect.top + 28 ? -8 : py > rect.bottom - 28 ? 8 : 0
            if (speed) {
              area.scrollTop += speed
              target()
            }
          }
          frame = requestAnimationFrame(tick)
        }
        function move(e: globalThis.PointerEvent) {
          if (e.pointerId !== pointerId) return
          px = e.clientX
          py = e.clientY
          if (!preview) {
            if (Math.hypot(px - x, py - y) < 6) return
            source.setPointerCapture(pointerId)
            source.dataset.moving = 'true'
            preview = document.createElement('div')
            preview.className = 'pack-drag-preview'
            preview.setAttribute('aria-hidden', 'true')
            preview.textContent =
              source.querySelector('strong, .author-mod > span')?.textContent || id
            if (moving.length > 1) preview.textContent += ' × ' + moving.length
            document.body.append(preview)
            frame = requestAnimationFrame(tick)
          }
          preview.style.transform =
            'translate(' +
            Math.min(px + 12, window.innerWidth - preview.offsetWidth - 8) +
            'px,' +
            Math.min(py + 12, window.innerHeight - preview.offsetHeight - 8) +
            'px)'
          target()
        }
        cleanup.current = stop
        window.addEventListener('pointermove', move, options)
        window.addEventListener(
          'pointerup',
          (e) => {
            if (e.pointerId !== pointerId) return
            px = e.clientX
            py = e.clientY
            const dest = preview && target()
            stop()
            if (dest) {
              const next = dropGroup(ids, moving, dest.selected, dest.slot, sortable, limit)
              if (next !== ids) {
                setSelection({ ...selection, keys: [] })
                change(next)
              }
            }
          },
          options,
        )
        window.addEventListener(
          'keydown',
          (e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              stop()
            }
          },
          { ...options, capture: true },
        )
        window.addEventListener('blur', stop, options)
        source.addEventListener('lostpointercapture', stop, options)
        window.addEventListener('pointercancel', stop, options)
      },
    }
  }
  return { row, check }
}
