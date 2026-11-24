import { arrayMove } from '@dnd-kit/sortable'

export const UNSECTIONED = 'unsectioned'

/** `order` = section ids top to bottom; `cards` maps a container (UNSECTIONED or a section id) to its card ids. */
export type Layout = { order: string[]; cards: Record<string, string[]> }

/** Container that `id` refers to: a container id itself, or the container holding that card. */
export function containerOf(l: Layout, id: string): string | undefined {
  if (id in l.cards) return id
  return Object.keys(l.cards).find((c) => l.cards[c]!.includes(id))
}

/** Move a card next to `overId` (a card or a container; a container means "append"), across containers if needed. */
export function moveCard(l: Layout, activeId: string, overId: string): Layout {
  const from = containerOf(l, activeId)
  const to = containerOf(l, overId)
  if (!from || !to || activeId === overId) return l
  const target = l.cards[to]!
  const overIndex = overId in l.cards ? target.length : target.indexOf(overId)
  if (from === to) {
    const at = overId in l.cards ? target.length - 1 : overIndex
    return { ...l, cards: { ...l.cards, [to]: arrayMove(target, target.indexOf(activeId), at) } }
  }
  const without = l.cards[from]!.filter((c) => c !== activeId)
  const next = [...target.slice(0, overIndex), activeId, ...target.slice(overIndex)]
  return { ...l, cards: { ...l.cards, [from]: without, [to]: next } }
}

/** Move a section to where `overId` (a section or a card inside one) sits. */
export function moveSection(l: Layout, activeId: string, overId: string): Layout {
  const over = containerOf(l, overId)
  const from = l.order.indexOf(activeId)
  const to = over ? l.order.indexOf(over) : -1
  if (from < 0 || to < 0 || from === to) return l
  return { ...l, order: arrayMove(l.order, from, to) }
}

/** Arguments for ONE `reorder_quiz` call. Question sort_order is global in display order (unsectioned first). */
export function reorderPayload(l: Layout) {
  const containers = [UNSECTIONED, ...l.order]
  let n = 0
  return {
    p_sections: l.order.map((id, sort_order) => ({ id, sort_order })),
    p_questions: containers.flatMap((c) =>
      (l.cards[c] ?? []).map((id) => ({ id, section_id: c === UNSECTIONED ? null : c, sort_order: n++ })),
    ),
  }
}

/** Initial layout from the DB rows; both lists are expected sorted by sort_order. */
export function buildLayout(sections: { id: string }[], questions: { id: string; section_id: string | null }[]): Layout {
  const cards: Layout['cards'] = { [UNSECTIONED]: [], ...Object.fromEntries(sections.map((s) => [s.id, [] as string[]])) }
  for (const q of questions) (cards[q.section_id ?? UNSECTIONED] ?? cards[UNSECTIONED]!).push(q.id)
  return { order: sections.map((s) => s.id), cards }
}
