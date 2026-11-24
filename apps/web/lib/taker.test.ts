import { describe, expect, it } from 'vitest'
import {
  AlreadyAnswered, fetchTakerQuiz, finishSession, friendlyError, grade, groupBySection, isAlreadyAnswered, isAnswered, parseTakerQuiz, revealAnswer, startSession, type Rpc, type TakerQuestion,
} from './taker'
import { track } from './track'

function fakeRpc(result: { data?: unknown; error?: { message: string } | null } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const sb: Rpc = {
    rpc: (fn, args) => {
      calls.push({ fn, args: args as Record<string, unknown> })
      return Promise.resolve({ data: result.data ?? null, error: result.error ?? null })
    },
  }
  return { sb, calls }
}

const q = (id: string, section: string | null, position: number): TakerQuestion => ({
  id, section_id: section, position, tier: 1, source_page: 1,
  variant: { id: `v-${id}`, variant_type: 'mcq', question_text: 'Q', choices: ['a', 'b'] },
})
const ctx = { sessionId: 's1', mode: 'normal' as const }

describe('grade args', () => {
  it('sends the selected index for an answer and never a key', async () => {
    const { sb, calls } = fakeRpc()
    await grade(sb, ctx, q('1', null, 0), { kind: 'answer', answer: { index: 2 }, timeMs: 900 })
    expect(calls[0].fn).toBe('grade_attempt')
    expect(calls[0].args).toMatchObject({ p_session_id: 's1', p_question_id: '1', p_variant_id: 'v-1', p_mode: 'normal', p_selected_index: 2, p_time_ms: 900 })
    expect(Object.keys(calls[0].args).some((k) => /correct_answer/.test(k))).toBe(false)
  })
  it('marks skips', async () => {
    const { sb, calls } = fakeRpc()
    await grade(sb, ctx, q('1', null, 0), { kind: 'skip' })
    expect(calls[0].args).toMatchObject({ p_is_skipped: true })
  })
  it('sends flashcard self-grade and exam level', async () => {
    const { sb, calls } = fakeRpc()
    await grade(sb, { sessionId: 's1', mode: 'flashcard', examLevel: 1 }, q('1', null, 0), { kind: 'self', correct: true })
    expect(calls[0].args).toMatchObject({ p_mode: 'flashcard', p_self_correct: true, p_exam_level: 1 })
  })
  it('throws the server error message', async () => {
    const { sb } = fakeRpc({ error: { message: 'forbidden' } })
    await expect(grade(sb, ctx, q('1', null, 0), { kind: 'skip' })).rejects.toThrow('forbidden')
  })
})

describe('session rpcs', () => {
  it('starts and finishes sessions via rpc', async () => {
    const { sb, calls } = fakeRpc({ data: 'sess' })
    expect(await startSession(sb, 'quiz', 'tiered', 3)).toBe('sess')
    await finishSession(sb, 'sess')
    expect(calls.map((c) => c.fn)).toEqual(['start_quiz_session', 'finish_session'])
    expect(calls[0].args).toEqual({ p_quiz_id: 'quiz', p_mode: 'tiered', p_exam_level: 3 })
  })
})

describe('parseTakerQuiz', () => {
  it('rejects malformed payloads and stringifies choices', async () => {
    expect(() => parseTakerQuiz({})).toThrow()
    const raw = { quiz: { id: 'q' }, sections: [], questions: [{ ...q('1', null, 0), variant: { id: 'v', variant_type: 'mcq', question_text: 'x', choices: [1, 'b'] } }] }
    const { sb } = fakeRpc({ data: raw })
    expect((await fetchTakerQuiz(sb, 'q')).questions[0].variant.choices).toEqual(['1', 'b'])
  })
})

describe('groupBySection', () => {
  it('orders unsectioned first, then sections by sort_order, dropping empty ones', () => {
    const quiz = {
      quiz: { id: 'z', title: 't', description: null, subject_id: 's' },
      sections: [
        { id: 'b', title: 'B', description: null, sort_order: 1 },
        { id: 'a', title: 'A', description: null, sort_order: 0 },
        { id: 'c', title: 'Empty', description: null, sort_order: 2 },
      ],
      questions: [q('1', 'b', 2), q('2', 'a', 1), q('3', null, 0)],
    }
    expect(groupBySection(quiz).map((g) => [g.title, g.questions.map((x) => x.id)])).toEqual([['General', ['3']], ['A', ['2']], ['B', ['1']]])
  })
})

describe('isAnswered', () => {
  it('checks per type', () => {
    expect(isAnswered('mcq', { index: 0 })).toBe(true)
    expect(isAnswered('mcq', {})).toBe(false)
    expect(isAnswered('checkbox', { indices: [] })).toBe(false)
    expect(isAnswered('sentence', { text: '  ' })).toBe(false)
    expect(isAnswered('sentence', { text: 'x' })).toBe(true)
  })
})

describe('track', () => {
  it('inserts an outbox row without awaiting', () => {
    const rows: unknown[] = []
    const sb = { from: () => ({ insert: (r: unknown) => (rows.push(r), Promise.resolve({})) }) }
    track(sb, { userId: 'u', subjectId: 's', event: 'taker.normal', route: '/taker/x' })
    expect(rows).toEqual([{ user_id: 'u', subject_id: 's', event_name: 'taker.normal', route: '/taker/x', payload: {} }])
  })
  it('swallows failures', async () => {
    const boom = { from: () => ({ insert: () => Promise.reject(new Error('rls')) }) }
    expect(() => track(boom, { userId: 'u', subjectId: null, event: 'e', route: '/' })).not.toThrow()
    const sync = { from: () => { throw new Error('x') } }
    expect(() => track(sync, { userId: 'u', subjectId: null, event: 'e', route: '/' })).not.toThrow()
    await Promise.resolve()
  })
})

describe('friendlyError / AlreadyAnswered (0012)', () => {
  it('maps live and eligibility errors to friendly text', async () => {
    expect(friendlyError('quiz is live')).toBe('This quiz is in a live game right now')
    expect(friendlyError('session full')).toBe('This game is full.')
    expect(friendlyError('no live-eligible questions')).toMatch(/2 to 4 choices/)
    expect(friendlyError('session already started')).toBe('This game has already started')
    expect(friendlyError('boom')).toBe('boom')
    const { sb } = fakeRpc({ error: { message: 'quiz is live' } })
    await expect(revealAnswer(sb, 's', 'q')).rejects.toThrow('in a live game right now')
  })
  it('grade throws AlreadyAnswered on a repeat so callers can treat it as success', async () => {
    const { sb } = fakeRpc({ error: { message: 'already answered' } })
    await expect(grade(sb, ctx, q('1', null, 0), { kind: 'skip' })).rejects.toBeInstanceOf(AlreadyAnswered)
    expect(isAlreadyAnswered('P0001: Already answered')).toBe(true)
  })
})
