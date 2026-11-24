'use client'
import { useEffect, useRef } from 'react'
import { clampBox, nudge, type El } from '@/lib/reviewer'
import { ElementBody, elementStyle } from './element-view'

type Props = {
  el: El
  urls: Record<string, string>
  selected: boolean
  onSelect: (id: string) => void
  onMove: (id: string, x: number, y: number) => void
  onResize: (id: string, w: number, h: number) => void
  onDelete: (id: string) => void
}

const GRIP = 18 // px of the bottom-right corner reserved for the native resize handle

/** Draggable (Pointer Events) + natively resizable (CSS `resize`, read through ResizeObserver) page element. */
export function CanvasItem({ el, urls, selected, onSelect, onMove, onResize, onDelete }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(el)
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null)

  useEffect(() => { latest.current = el })

  useEffect(() => {
    const node = ref.current!
    const ro = new ResizeObserver(() => {
      const cur = latest.current
      const w = node.offsetWidth
      const h = node.offsetHeight
      if (Math.abs(w - cur.w) >= 1 || Math.abs(h - cur.h) >= 1) onResize(cur.id, w, h)
    })
    ro.observe(node)
    return () => ro.disconnect()
  }, [onResize])

  function down(e: React.PointerEvent<HTMLDivElement>) {
    onSelect(el.id)
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX > r.right - GRIP && e.clientY > r.bottom - GRIP) return // let the browser resize
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { px: e.clientX, py: e.clientY, x: el.x, y: el.y }
  }

  function move(e: React.PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d) return
    const { x, y } = clampBox(d.x + e.clientX - d.px, d.y + e.clientY - d.py, el.w, el.h)
    if (x !== el.x || y !== el.y) onMove(el.id, x, y)
  }

  function endDrag() { drag.current = null }

  function key(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Delete') return onDelete(el.id)
    const d = nudge(e.key, e.shiftKey)
    if (!d) return
    e.preventDefault()
    const { x, y } = clampBox(el.x + d[0], el.y + d[1], el.w, el.h)
    onMove(el.id, x, y)
  }

  return (
    <div
      ref={ref}
      role="group"
      tabIndex={0}
      aria-label={`${el.element_type.replace('_', ' ')} element`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onKeyDown={key}
      style={{ ...elementStyle(el), resize: 'both', overflow: 'hidden', touchAction: 'none' }}
      className={`cursor-move select-none ${selected ? 'outline-2 outline-blue-700' : 'outline-1 outline-gray-300 hover:outline-gray-500'}`}
    >
      <ElementBody el={el} urls={urls} />
    </div>
  )
}
