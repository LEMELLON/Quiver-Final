import { describe, expect, it } from 'vitest'
import { buildSchedule, recommendTier, retireCandidates, type MasteryRow } from './ta'

const row = (o: Partial<MasteryRow> & { question_id: string }): MasteryRow => ({
  quiz_id: 'q1', tier: 1, times_seen: 1, times_correct: 1, next_review_at: null, suggest_retire: false, retired_by_user: false, ...o,
})
const NOW = new Date('2026-01-10T00:00:00.000Z')
const quiz = { id: 'q1', subject_id: 's1', title: 'Cells' }

describe('recommendTier', () => {
  it('stays on tier 1 with too few answers', () => {
    expect(recommendTier([row({ question_id: 'a', times_seen: 3, times_correct: 3 })])).toMatchObject({ tier: 1 })
    expect(recommendTier([])).toMatchObject({ tier: 1 })
  })
  it('advances when tier accuracy >= 80% over >= 5 answers', () => {
    const r = recommendTier([row({ question_id: 'a', times_seen: 5, times_correct: 4 })])
    expect(r.tier).toBe(2)
    expect(r.reason).toContain('Tier 1 passed')
  })
  it('stays when accuracy is below 80%', () => {
    const r = recommendTier([row({ question_id: 'a', times_seen: 10, times_correct: 7 })])
    expect(r).toMatchObject({ tier: 1 })
    expect(r.reason).toContain('below 80%')
  })
  it('caps at tier 3', () => {
    const rows = [1, 2, 3].map((tier) => row({ question_id: `t${tier}`, tier, times_seen: 5, times_correct: 5 }))
    expect(recommendTier(rows).tier).toBe(3)
  })
})

describe('retireCandidates', () => {
  it('lists suggested, not-yet-retired rows', () => {
    const rows = [
      row({ question_id: 'a', suggest_retire: true }),
      row({ question_id: 'b', suggest_retire: true, retired_by_user: true }),
      row({ question_id: 'c' }),
    ]
    expect(retireCandidates(rows).map((r) => r.question_id)).toEqual(['a'])
  })
})

describe('buildSchedule', () => {
  it('schedules a never-attempted quiz for tomorrow', () => {
    const [item] = buildSchedule([], [quiz], [], NOW)
    expect(item).toMatchObject({ quiz_id: 'q1', subject_id: 's1', target_tier: 1, scheduled_for: '2026-01-11T00:00:00.000Z' })
    expect(item.reason).toContain('not attempted')
  })
  it('uses the earliest next_review_at among non-retired questions', () => {
    const rows = [
      row({ question_id: 'a', next_review_at: '2026-02-01T00:00:00.000Z' }),
      row({ question_id: 'b', next_review_at: '2026-01-20T00:00:00.000Z' }),
      row({ question_id: 'c', next_review_at: '2026-01-12T00:00:00.000Z', retired_by_user: true }),
    ]
    expect(buildSchedule(rows, [quiz], [], NOW)[0].scheduled_for).toBe('2026-01-20T00:00:00.000Z')
  })
  it('adds a weak subset item at 3+ questions under 60%', () => {
    const weak = ['a', 'b', 'c'].map((id) => row({ question_id: id, times_seen: 5, times_correct: 2, next_review_at: '2026-01-15T00:00:00.000Z' }))
    expect(buildSchedule(weak, [quiz], [], NOW).map((i) => i.reason.split(' ')[0])).toEqual(['Retake', 'Weak'])
    expect(buildSchedule(weak.slice(0, 2), [quiz], [], NOW)).toHaveLength(1)
  })
  it('dedupes against pending items', () => {
    const weak = ['a', 'b', 'c'].map((id) => row({ question_id: id, times_seen: 5, times_correct: 2 }))
    const pending = [{ quiz_id: 'q1', reason: 'Retake "Cells": next review due' }]
    expect(buildSchedule(weak, [quiz], pending, NOW).map((i) => i.reason.split(' ')[0])).toEqual(['Weak'])
    expect(buildSchedule(weak, [quiz], [...pending, { quiz_id: 'q1', reason: 'Weak subset in "Cells": 3' }], NOW)).toEqual([])
  })
})

describe('retired questions', () => {
  it('are ignored for target tier, review date and weak subset', () => {
    const retired = ['a', 'b', 'c'].map((id) => row({ question_id: id, times_seen: 5, times_correct: 0, retired_by_user: true, next_review_at: '2026-01-11T00:00:00.000Z' }))
    const items = buildSchedule(retired, [quiz], [], NOW)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ target_tier: 1, scheduled_for: '2026-01-11T00:00:00.000Z' })
    expect(items[0].reason).toContain('not attempted')
  })
})
