import { describe, expect, it } from 'vitest'
import { loadTa } from './ta-data'

const quizPayload = (id: string, qid: string) => ({
  quiz: { id, title: id, description: null, subject_id: 's' },
  sections: [],
  questions: [{ id: qid, section_id: null, position: 0, tier: 2, source_page: 1, variant: { id: 'v', variant_type: 'mcq', question_text: 'Q', choices: ['a', 'b'] } }],
})

function fakeDb() {
  const usedIn: string[] = []
  const mastery = [
    { question_id: 'q-good', times_seen: 2, times_correct: 1, next_review_at: null, suggest_retire: false, retired_by_user: false },
    { question_id: 'q-other', times_seen: 1, times_correct: 1, next_review_at: null, suggest_retire: false, retired_by_user: false },
  ]
  const table = (rows: unknown[]) => {
    const b: Record<string, unknown> = {
      select: () => b, eq: () => b, order: () => b,
      in: () => { usedIn.push('in'); return b },
      then: (r: (v: unknown) => unknown) => r({ data: rows }),
    }
    return b
  }
  const sb = {
    from: (t: string) => table(t === 'quizzes' ? [{ id: 'good', subject_id: 's', title: 'Good' }, { id: 'bad', subject_id: 's', title: 'Bad' }] : t === 'user_question_mastery' ? mastery : []),
    rpc: (_fn: string, a: { p_quiz_id: string }) => Promise.resolve({ data: a.p_quiz_id === 'good' ? quizPayload('good', 'q-good') : null, error: null }),
  }
  return { sb: sb as never, usedIn }
}

describe('loadTa', () => {
  it('skips a failing quiz, filters mastery in memory and never uses .in()', async () => {
    const { sb, usedIn } = fakeDb()
    const r = await loadTa(sb, 's')
    expect(usedIn).toEqual([])
    expect(r.rows.map((x) => x.question_id)).toEqual(['q-good'])
    expect(r.rows[0]).toMatchObject({ quiz_id: 'good', tier: 2 })
  })
})
