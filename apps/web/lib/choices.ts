import { arrayMove } from '@dnd-kit/sortable'
import type { Key } from './convert'

type Editable = { choices: string[]; key: Key }

/** Apply an index permutation to the choices and to the stored key (null drops the index). */
function remap(d: Editable, choices: string[], map: (i: number) => number | null): Editable {
  const index = d.key.index === undefined ? undefined : (map(d.key.index) ?? 0)
  const indices = d.key.indices?.flatMap((i) => map(i) ?? []).sort((a, b) => a - b)
  return { choices, key: { ...d.key, ...(index !== undefined && { index }), ...(indices && { indices }) } }
}

export function moveChoice(d: Editable, from: number, to: number): Editable {
  if (to < 0 || to >= d.choices.length || from === to) return d
  const map = (i: number) => (i === from ? to : from < to && i > from && i <= to ? i - 1 : from > to && i >= to && i < from ? i + 1 : i)
  return remap(d, arrayMove(d.choices, from, to), map)
}

/** Removing the correct choice (or a checkbox's last correct one) is refused: state comes back unchanged with a `reason`. */
export function removeChoice(d: Editable, at: number): Editable & { reason?: string } {
  const { index, indices } = d.key
  if (index === at || (indices?.length === 1 && indices[0] === at)) return { ...d, reason: 'Mark another choice as correct before removing this one.' }
  return remap(d, d.choices.filter((_, i) => i !== at), (i) => (i === at ? null : i > at ? i - 1 : i))
}
