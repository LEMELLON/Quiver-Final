import { describe, expect, it } from 'vitest'
import { UNSECTIONED, buildLayout, moveCard, moveSection, reorderPayload, type Layout } from './reorder'

const layout: Layout = { order: ['s1', 's2'], cards: { [UNSECTIONED]: ['u1'], s1: ['a', 'b'], s2: [] } }

describe('moveCard', () => {
  it('reorders inside a section', () => {
    expect(moveCard(layout, 'a', 'b').cards.s1).toEqual(['b', 'a'])
  })
  it('moves across sections, before the target card', () => {
    const l = moveCard(layout, 'u1', 'b')
    expect(l.cards).toEqual({ [UNSECTIONED]: [], s1: ['a', 'u1', 'b'], s2: [] })
  })
  it('dropping on an empty container (or its header id) appends', () => {
    expect(moveCard(layout, 'a', 's2').cards).toMatchObject({ s1: ['b'], s2: ['a'] })
    expect(moveCard(layout, 'a', UNSECTIONED).cards).toMatchObject({ [UNSECTIONED]: ['u1', 'a'], s1: ['b'] })
  })
  it('ignores unknown ids and self-drops', () => {
    expect(moveCard(layout, 'a', 'a')).toBe(layout)
    expect(moveCard(layout, 'zzz', 'a')).toBe(layout)
  })
})

describe('moveSection / reorderPayload', () => {
  it('moves a section to the position of a card inside another section', () => {
    expect(moveSection(layout, 's1', 's2').order).toEqual(['s2', 's1'])
    expect(moveSection(layout, 's2', 'a').order).toEqual(['s2', 's1'])
  })
  it('builds one payload with global question order and null section for unsectioned', () => {
    const l = moveCard(moveSection(layout, 's2', 's1'), 'u1', 'b')
    expect(reorderPayload(l)).toEqual({
      p_sections: [{ id: 's2', sort_order: 0 }, { id: 's1', sort_order: 1 }],
      p_questions: [
        { id: 'a', section_id: 's1', sort_order: 0 },
        { id: 'u1', section_id: 's1', sort_order: 1 },
        { id: 'b', section_id: 's1', sort_order: 2 },
      ],
    })
  })
})

describe('buildLayout', () => {
  it('groups questions by section in order; orphans go to unsectioned', () => {
    const l = buildLayout([{ id: 's1' }, { id: 's2' }], [
      { id: 'a', section_id: 's2' }, { id: 'b', section_id: null }, { id: 'c', section_id: 's2' }, { id: 'd', section_id: 'gone' },
    ])
    expect(l).toEqual({ order: ['s1', 's2'], cards: { [UNSECTIONED]: ['b', 'd'], s1: [], s2: ['a', 'c'] } })
  })
})

describe('moveCard emptying a section', () => {
  it('moves the last card of a section into an empty one', () => {
    const l: Layout = { order: ['s1', 's2'], cards: { [UNSECTIONED]: [], s1: ['a'], s2: [] } }
    expect(moveCard(l, 'a', 's2').cards).toEqual({ [UNSECTIONED]: [], s1: [], s2: ['a'] })
  })
})
