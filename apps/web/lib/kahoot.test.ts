import { describe, expect, it } from 'vitest'
import { isKahootEligible, points } from './kahoot'

describe('points (matches submit_live_answer)', () => {
  it('is 0 when wrong', () => expect(points(false, 100, 20000, 3)).toBe(0))
  it('awards 1000 for an instant first answer', () => expect(points(true, 0, 20000, 1)).toBe(1000))
  it('awards 500 at the buzzer', () => expect(points(true, 20000, 20000, 1)).toBe(500))
  it('scales linearly with speed', () => expect(points(true, 10000, 20000, 1)).toBe(750))
  it('adds 100 per streak step, capped at +500', () => {
    expect(points(true, 20000, 20000, 2)).toBe(600)
    expect(points(true, 20000, 20000, 6)).toBe(1000)
    expect(points(true, 20000, 20000, 50)).toBe(1000)
  })
  it('clamps elapsed past the limit', () => expect(points(true, 99999, 20000, 1)).toBe(500))
})

describe('points vs SQL formula (0010 submit_live_answer)', () => {
  // round(500 + 500*(1 - elapsed/limit)) + 100*LEAST(streak-1, 5); SQL rejects elapsed > limit ("time up"), so only 0..limit is comparable.
  const sql = (e: number, l: number, s: number) => Math.round(500 + 500 * (1 - e / l)) + 100 * Math.min(s - 1, 5)
  it('matches across elapsed 0..limit and streaks 1..8', () => {
    for (const e of [0, 1, 999, 10000, 19999, 20000]) for (let s = 1; s <= 8; s++) expect(points(true, e, 20000, s)).toBe(sql(e, 20000, s))
  })
  it('streak bonus stops growing after the 6th correct; negative elapsed clamps to full marks', () => {
    expect(points(true, 0, 20000, 6)).toBe(points(true, 0, 20000, 7))
    expect(points(true, -50, 20000, 1)).toBe(1000)
  })
})

describe('isKahootEligible', () => {
  const v = (variant_type: string, n: number) => ({ variant: { variant_type, choices: Array(n).fill('x') } })
  it('allows mcq/tf/situational with 2-4 choices only', () => {
    expect(isKahootEligible(v('mcq', 4))).toBe(true)
    expect(isKahootEligible(v('true_false', 2))).toBe(true)
    expect(isKahootEligible(v('mcq', 5))).toBe(false)
    expect(isKahootEligible(v('mcq', 1))).toBe(false)
    expect(isKahootEligible(v('checkbox', 3))).toBe(false)
    expect(isKahootEligible(v('sentence', 0))).toBe(false)
  })
})
