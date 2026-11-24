import type { Key, VariantType } from './convert'

export const PAGE_W = 794
export const PAGE_H = 1123

export type ElementType = 'question_copy' | 'keypoint' | 'flashcard' | 'diagram' | 'text' | 'shape' | 'qr_block'
export type Payload = Record<string, unknown>
export type Style = { fontSize?: number; color?: string; background?: string; border?: boolean }

/** A reviewer_elements row. `override_payload` is a SNAPSHOT: editing it never touches questions/variants. */
export type El = {
  id: string
  reviewer_id: string
  page_index: number
  element_type: ElementType
  source_question_id: string | null
  source_highlight_id: string | null
  source_figure_id: string | null
  x: number
  y: number
  w: number
  h: number
  z_index: number
  override_payload: Payload
  style_json: Style
}

/** A question as shown in the tray: default variant + answer text, read-only source for snapshots. */
export type TrayQuestion = {
  id: string
  quizId: string
  quizTitle: string
  term: string
  type: VariantType
  stem: string
  choices: string[]
  answer: string
  snippets: [string, string, string]
}

export function answerText(type: VariantType, choices: string[], key: Key): string {
  if (type === 'sentence') return key.texts?.join(' / ') ?? ''
  if (type === 'checkbox') return (key.indices ?? []).map((i) => choices[i]).filter(Boolean).join(', ')
  return choices[key.index ?? -1] ?? ''
}

export type Addable =
  | { kind: 'question'; q: TrayQuestion }
  | { kind: 'keypoint'; q: TrayQuestion; text: string }
  | { kind: 'flashcard'; q: TrayQuestion }
  | { kind: 'highlight'; id: string; snippet: string }
  | { kind: 'figure'; id: string; path: string; caption: string | null }
  | { kind: 'diagram'; mermaid: string }
  | { kind: 'text' }
  | { kind: 'shape' }

/** Builds a new element holding a snapshot of the source; the source row is referenced, never modified. */
export function makeElement(a: Addable, reviewerId: string, page: number, slot: number): El {
  const base = {
    id: crypto.randomUUID(), reviewer_id: reviewerId, page_index: page, x: 24 + (slot % 10) * 16, y: 24 + (slot % 10) * 16,
    z_index: slot, source_question_id: null, source_highlight_id: null, source_figure_id: null, style_json: {} as Style,
  }
  switch (a.kind) {
    case 'question':
      return { ...base, element_type: 'question_copy', w: 360, h: 200, source_question_id: a.q.id,
        override_payload: { term: a.q.term, stem: a.q.stem, choices: a.q.choices, answer: a.q.answer } }
    case 'keypoint':
      return { ...base, element_type: 'keypoint', w: 240, h: 80, source_question_id: a.q.id, override_payload: { term: a.q.term, text: a.text } }
    case 'flashcard':
      return { ...base, element_type: 'flashcard', w: 240, h: 140, source_question_id: a.q.id,
        override_payload: { term: a.q.term, front: a.q.stem, back: a.q.answer } }
    case 'highlight':
      return { ...base, element_type: 'text', w: 260, h: 90, source_highlight_id: a.id, override_payload: { text: a.snippet } }
    case 'figure':
      return { ...base, element_type: 'diagram', w: 300, h: 220, source_figure_id: a.id, override_payload: { path: a.path, caption: a.caption } }
    case 'diagram':
      return { ...base, element_type: 'diagram', w: 360, h: 260, override_payload: { mermaid: a.mermaid } }
    case 'text':
      return { ...base, element_type: 'text', w: 240, h: 80, override_payload: { text: 'Text' } }
    case 'shape':
      return { ...base, element_type: 'shape', w: 160, h: 100, override_payload: {}, style_json: { background: '#dbeafe', border: true } }
    default:
      throw new Error(`unknown addable ${a satisfies never}`)
  }
}

/** Editable payload fields per element type (inspector). `list` fields are one item per line. */
export const EDIT_FIELDS: Record<ElementType, { key: string; label: string; list?: boolean }[]> = {
  question_copy: [{ key: 'stem', label: 'Question' }, { key: 'choices', label: 'Choices (one per line)', list: true }, { key: 'answer', label: 'Answer' }],
  keypoint: [{ key: 'text', label: 'Text' }],
  text: [{ key: 'text', label: 'Text' }],
  flashcard: [{ key: 'front', label: 'Front' }, { key: 'back', label: 'Back' }],
  diagram: [],
  shape: [],
  qr_block: [],
}

export const fieldValue = (el: El, key: string, list?: boolean) => {
  const v = el.override_payload[key]
  return list ? (Array.isArray(v) ? v.join('\n') : '') : typeof v === 'string' ? v : ''
}

/** Copy-on-write edit: returns a patch for override_payload only. */
export function payloadPatch(el: El, key: string, raw: string, list?: boolean): { override_payload: Payload } {
  return { override_payload: { ...el.override_payload, [key]: list ? raw.split('\n') : raw } }
}

export const clampBox = (x: number, y: number, w: number, h: number) => ({
  x: Math.round(Math.min(Math.max(x, 0), Math.max(PAGE_W - w, 0))),
  y: Math.round(Math.min(Math.max(y, 0), Math.max(PAGE_H - h, 0))),
})

/** Arrow-key nudge: 1px, or 10px with Shift. null for non-arrow keys. */
export function nudge(key: string, shift: boolean): [number, number] | null {
  const d = shift ? 10 : 1
  const v: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
  return v[key] ?? null
}

/** New z_index putting `id` above (forward) or below (back) every other element on its page. */
export function restack(els: El[], id: string, dir: 'forward' | 'back'): number {
  const me = els.find((e) => e.id === id)
  const zs = els.filter((e) => e.id !== id && e.page_index === me?.page_index).map((e) => e.z_index)
  if (!zs.length) return me?.z_index ?? 0
  return dir === 'forward' ? Math.max(...zs) + 1 : Math.min(...zs) - 1
}

export type Card = { front: string; back: string }
export function cards(els: El[]): Card[] {
  return els.flatMap((e): Card[] => {
    const p = e.override_payload
    const [front, back] = e.element_type === 'flashcard' ? [p.front, p.back] : e.element_type === 'question_copy' ? [p.stem, p.answer] : []
    return typeof front === 'string' && typeof back === 'string' && front.trim() ? [{ front, back }] : []
  })
}

/** Backs reordered so each row is mirrored: duplex printing flips on the long edge, so card i's back lands behind it. */
export function mirroredBacks(list: Card[], cols: number): Card[] {
  const out: Card[] = []
  for (let i = 0; i < list.length; i += cols) {
    const row = list.slice(i, i + cols)
    while (row.length < cols) row.push({ front: '', back: '' }) // a lone last card's back must still land in the mirrored column
    out.push(...row.reverse())
  }
  return out
}

/** Short search terms for rankFigures: stored question terms, else distinct longer words of element text. */
export function elementTerms(els: El[], max = 40): string[] {
  const terms = new Set<string>()
  for (const e of els) {
    const p = e.override_payload
    if (typeof p.term === 'string' && p.term.trim()) { terms.add(p.term.trim()); continue }
    for (const k of ['text', 'stem', 'front'] as const) {
      if (typeof p[k] === 'string') for (const w of (p[k] as string).split(/\W+/)) if (w.length >= 5) terms.add(w)
    }
  }
  return [...terms].slice(0, max)
}
