import { describe, expect, it } from 'vitest'
import { PAGE_H, PAGE_W } from './reviewer'
import {
  answerText, cards, clampBox, elementTerms, fieldValue, makeElement, mirroredBacks, nudge, payloadPatch, restack, type El, type TrayQuestion,
} from './reviewer'

const q: TrayQuestion = {
  id: 'q1', quizId: 'z', quizTitle: 'Quiz', term: 'Dog', type: 'mcq', stem: 'The ___ barks', choices: ['Cat', 'Dog'], answer: 'Dog',
  snippets: ['s', 'q', 'a'],
}
const el = (over: Partial<El> = {}): El => ({ ...makeElement({ kind: 'question', q }, 'r', 0, 0), ...over })

describe('answerText', () => {
  it('maps keys to answer text per type', () => {
    expect(answerText('mcq', ['A', 'B'], { index: 1 })).toBe('B')
    expect(answerText('checkbox', ['A', 'B', 'C'], { indices: [0, 2] })).toBe('A, C')
    expect(answerText('sentence', [], { texts: ['x', 'y'] })).toBe('x / y')
  })
})

describe('makeElement', () => {
  it('snapshots the question and references the source id', () => {
    const e = el()
    expect(e).toMatchObject({ element_type: 'question_copy', source_question_id: 'q1', override_payload: { stem: 'The ___ barks', answer: 'Dog' } })
  })
  it('maps figures and highlights onto allowed element types', () => {
    expect(makeElement({ kind: 'figure', id: 'f', path: 'p', caption: null }, 'r', 0, 0)).toMatchObject({ element_type: 'diagram', source_figure_id: 'f' })
    expect(makeElement({ kind: 'highlight', id: 'h', snippet: 'hi' }, 'r', 0, 0)).toMatchObject({ element_type: 'text', source_highlight_id: 'h' })
  })
})

describe('editing', () => {
  it('payloadPatch only returns override_payload and keeps other fields', () => {
    const e = el()
    const patch = payloadPatch(e, 'stem', 'New stem')
    expect(Object.keys(patch)).toEqual(['override_payload'])
    expect(patch.override_payload).toMatchObject({ stem: 'New stem', answer: 'Dog' })
    expect(fieldValue({ ...e, ...patch }, 'stem')).toBe('New stem')
    expect(payloadPatch(e, 'choices', 'a\nb', true).override_payload.choices).toEqual(['a', 'b'])
  })
  it('clamps to the A4 page and nudges 1px / 10px', () => {
    expect(clampBox(-5, 2000, 100, 100)).toEqual({ x: 0, y: 1023 })
    expect(clampBox(790, 0, 100, 100)).toEqual({ x: 694, y: 0 })
    expect(nudge('ArrowLeft', false)).toEqual([-1, 0])
    expect(nudge('ArrowDown', true)).toEqual([0, 10])
    expect(nudge('a', false)).toBeNull()
  })
  it('restack goes above/below same-page peers only', () => {
    const els = [el({ id: 'a', z_index: 1 }), el({ id: 'b', z_index: 5 }), el({ id: 'c', z_index: 99, page_index: 1 })]
    expect(restack(els, 'a', 'forward')).toBe(6)
    expect(restack(els, 'b', 'back')).toBe(0)
  })
})

describe('flashcards', () => {
  it('builds cards from flashcard and question elements, and mirrors backs per row', () => {
    const list = cards([
      makeElement({ kind: 'flashcard', q }, 'r', 0, 0), makeElement({ kind: 'question', q }, 'r', 0, 1), makeElement({ kind: 'shape' }, 'r', 0, 2),
    ])
    expect(list).toHaveLength(2)
    const c = ['1', '2', '3', '4', '5'].map((s) => ({ front: s, back: s }))
    expect(mirroredBacks(c, 2).map((x) => x.back)).toEqual(['2', '1', '4', '3', '', '5'])
  })
})

describe('elementTerms', () => {
  it('prefers stored terms and falls back to longer words', () => {
    const t = elementTerms([el(), makeElement({ kind: 'text' }, 'r', 0, 1), el({ override_payload: { text: 'photosynthesis is key' } })])
    expect(t).toContain('Dog')
    expect(t).toContain('photosynthesis')
    expect(t).not.toContain('key')
  })
})

describe('clampBox keeps elements on the A4 page', () => {
  it.each([[-50, -80, 100, 100], [5000, 5000, 100, 100], [700, 1100, 300, 300], [0, 0, 2000, 3000], [10, 10, 0, 0], [-1, -1, -5, -5]])(
    'x=%d y=%d w=%d h=%d', (x, y, w, h) => {
      const c = clampBox(x, y, w, h)
      expect(c.x).toBeGreaterThanOrEqual(0)
      expect(c.y).toBeGreaterThanOrEqual(0)
      if (w <= PAGE_W) expect(c.x + w).toBeLessThanOrEqual(PAGE_W)
      if (h <= PAGE_H) expect(c.y + h).toBeLessThanOrEqual(PAGE_H)
      if (w > PAGE_W) expect(c.x).toBe(0) // oversized: pinned to the top-left edge
    },
  )
})
