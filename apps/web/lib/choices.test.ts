import { describe, expect, it } from 'vitest'
import { moveChoice, removeChoice } from './choices'

describe('choice editing keeps the answer key pointing at the same text', () => {
  const d = { choices: ['a', 'b', 'c', 'd'], key: { index: 1, indices: [1, 3] } }

  it('moves down and up', () => {
    const down = moveChoice(d, 1, 3)
    expect(down.choices).toEqual(['a', 'c', 'd', 'b'])
    expect(down.key).toEqual({ index: 3, indices: [2, 3] })
    const up = moveChoice(d, 3, 0)
    expect(up.choices).toEqual(['d', 'a', 'b', 'c'])
    expect(up.key).toEqual({ index: 2, indices: [0, 2] })
  })

  it('ignores out-of-range moves', () => {
    expect(moveChoice(d, 0, -1)).toBe(d)
    expect(moveChoice(d, 3, 4)).toBe(d)
  })

  it('removes: shifts later indices and drops a removed correct one', () => {
    const r = removeChoice(d, 0)
    expect(r.choices).toEqual(['b', 'c', 'd'])
    expect(r.key).toEqual({ index: 0, indices: [0, 2] })
    expect(removeChoice({ choices: d.choices, key: { indices: [1, 3] } }, 1).key).toEqual({ indices: [2] })
  })

  it('refuses to remove the keyed choice or the last correct checkbox choice', () => {
    const mcq = { choices: ['a', 'b', 'c'], key: { index: 1 } }
    expect(removeChoice(mcq, 1)).toMatchObject({ choices: mcq.choices, key: mcq.key, reason: expect.any(String) })
    const cb = { choices: ['a', 'b', 'c'], key: { indices: [2] } }
    expect(removeChoice(cb, 2)).toMatchObject({ choices: cb.choices, key: cb.key, reason: expect.any(String) })
    expect(removeChoice(cb, 0).reason).toBeUndefined()
  })
})
