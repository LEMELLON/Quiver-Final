import { describe, expect, it } from 'vitest'
import { canAdvance, levelRules, nextStep, questionsForLevel, shuffled, tierStats, type Answered } from './tiers'

const mk = (n: number, tier: number, offset = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `t${tier}-${i}`, tier, position: offset + i }))
const qs = [...mk(5, 1), ...mk(5, 2, 5), ...mk(2, 3, 10)]
const ans = (id: string, tier: number, correct: boolean): Answered => ({ questionId: id, tier, correct })

describe('levels', () => {
  it('level 1 serves tier 1 only with instant feedback', () => {
    expect(levelRules(1)).toMatchObject({ maxTier: 1, feedback: 'instant', timerS: null })
    expect(questionsForLevel(qs, 1, 's').every((q) => q.tier === 1)).toBe(true)
  })
  it('level 2 serves tiers 1-2, level 3 all tiers with feedback at end', () => {
    expect(new Set(questionsForLevel(qs, 2, 's').map((q) => q.tier))).toEqual(new Set([1, 2]))
    expect(levelRules(3)).toMatchObject({ maxTier: 3, feedback: 'end' })
  })
  it('level 4 is timed and shuffled deterministically', () => {
    expect(levelRules(4).timerS).toBeGreaterThan(0)
    const a = questionsForLevel(qs, 4, 'quiz-1').map((q) => q.id)
    expect(a).toEqual(questionsForLevel(qs, 4, 'quiz-1').map((q) => q.id))
    expect(a).not.toEqual(questionsForLevel(qs, 3, 'quiz-1').map((q) => q.id))
    expect([...a].sort()).toEqual(qs.map((q) => q.id).sort())
  })
  it('shuffled does not mutate its input', () => {
    const src = [1, 2, 3, 4, 5]
    shuffled(src, 'x')
    expect(src).toEqual([1, 2, 3, 4, 5])
  })
})

describe('canAdvance', () => {
  it('needs >= 80% over >= 5 answers', () => {
    expect(canAdvance({ answered: 5, correct: 4 })).toBe(true)
    expect(canAdvance({ answered: 5, correct: 3 })).toBe(false)
    expect(canAdvance({ answered: 4, correct: 4 })).toBe(false)
  })
  it('tierStats counts per tier', () => {
    expect(tierStats([ans('a', 1, true), ans('b', 1, false), ans('c', 2, true)], 1)).toEqual({ answered: 2, correct: 1 })
  })
})

describe('nextStep', () => {
  it('starts at tier 1', () => {
    expect(nextStep(qs, 3, [], 's')).toMatchObject({ kind: 'question', tier: 1 })
  })
  it('advances to tier 2 once tier 1 passes', () => {
    const answers = mk(5, 1).map((q, i) => ans(q.id, 1, i < 4))
    expect(nextStep(qs, 3, answers, 's')).toMatchObject({ kind: 'question', tier: 2 })
  })
  it('stops at a tier that is exhausted below 80%', () => {
    const answers = mk(5, 1).map((q, i) => ans(q.id, 1, i < 2))
    expect(nextStep(qs, 3, answers, 's')).toEqual({ kind: 'done', stoppedAtTier: 1 })
  })
  it('lets a small tier pass on all-correct', () => {
    const answers = [...mk(5, 1), ...mk(5, 2, 5)].map((q) => ans(q.id, q.tier, true))
    expect(nextStep(qs, 3, answers, 's')).toMatchObject({ kind: 'question', tier: 3 })
  })
  it('finishes cleanly after clearing every tier', () => {
    const answers = qs.map((q) => ans(q.id, q.tier, true))
    expect(nextStep(qs, 3, answers, 's')).toEqual({ kind: 'done', stoppedAtTier: null })
  })
  it('skips empty tiers', () => {
    expect(nextStep(mk(3, 3), 3, [], 's')).toMatchObject({ kind: 'question', tier: 3 })
  })
  it('level 4 ignores gating', () => {
    const answers = [ans(questionsForLevel(qs, 4, 's')[0].id, 1, false)]
    expect(nextStep(qs, 4, answers, 's').kind).toBe('question')
  })
})

describe('tier guarantees', () => {
  it('level 4 order is stable per seed, independent of input order, and varies by seed', () => {
    const a = questionsForLevel(qs, 4, 'seed-a').map((q) => q.id)
    expect(questionsForLevel([...qs].reverse(), 4, 'seed-a').map((q) => q.id).sort()).toEqual([...a].sort())
    expect(questionsForLevel(qs, 4, 'seed-a').map((q) => q.id)).toEqual(a)
    expect(questionsForLevel(qs, 4, 'seed-b').map((q) => q.id)).not.toEqual(a)
  })
  it('level 1 never serves tier 2/3, even after tier 1 is fully passed', () => {
    const all = mk(5, 1).map((q) => ans(q.id, 1, true))
    expect(nextStep(qs, 1, all, 's')).toEqual({ kind: 'done', stoppedAtTier: null })
    for (let i = 0; i < 5; i++) {
      const s = nextStep(qs, 1, all.slice(0, i), 's')
      if (s.kind === 'question') expect(s.tier).toBe(1)
    }
  })
})
