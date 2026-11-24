import { describe, expect, it } from 'vitest'
import { fetchExam, parseQrPayload, parseScanExam, staleWarning, submitExam, toAnswer, toggleBubble } from './qr'

const E = '00000000-0000-4000-8000-000000000001'
const H = 'abcdef0123456789'
const exam = parseScanExam({
  exam_id: E, quiz_id: 'quiz', version_hash: H + 'ffff', title: 'T',
  items: [
    { position: 1, question_id: 'q1', variant: { id: 'v1', variant_type: 'mcq', question_text: 'a', choices: ['x', 'y'] } },
    { position: 2, question_id: 'q2', variant: { id: 'v2', variant_type: 'checkbox', question_text: 'b', choices: ['x', 'y', 'z'] } },
    { position: 3, question_id: 'q3', variant: { id: 'v3', variant_type: 'sentence', question_text: 'c', choices: [] } },
  ],
})

describe('parseQrPayload', () => {
  it('accepts {e,h} and rejects everything else', () => {
    expect(parseQrPayload(JSON.stringify({ e: E, h: H }))).toEqual({ e: E, h: H })
    for (const bad of ['nope', '{}', JSON.stringify({ e: 'x', h: H }), JSON.stringify({ e: E, h: 'short' }), JSON.stringify({ e: E, h: 'ABCDEF0123456789' }), 'null'])
      expect(parseQrPayload(bad)).toBeNull()
  })
})

describe('staleWarning', () => {
  it('stops on stale or mismatched hash', () => {
    expect(staleWarning({ e: E, h: H }, exam)).toBeNull()
    expect(staleWarning({ e: E, h: H }, { ...exam, stale: true })).toMatch(/changed after printing/)
    expect(staleWarning({ e: E, h: '0000000000000000' }, exam)).toMatch(/does not match/)
  })
})

describe('answers', () => {
  it('maps bubbles per type and skips blanks', () => {
    expect(toAnswer('mcq', [1])).toEqual({ index: 1 })
    expect(toAnswer('checkbox', [0, 2])).toEqual({ indices: [0, 2] })
    expect(toAnswer('sentence', ' hi ')).toEqual({ text: 'hi' })
    expect(toAnswer('mcq', undefined)).toBeNull()
    expect(toAnswer('checkbox', [])).toBeNull()
    expect(toAnswer('sentence', '  ')).toBeNull()
  })
  it('single-select replaces, checkbox toggles', () => {
    expect(toggleBubble('mcq', [0], 2)).toEqual([2])
    expect(toggleBubble('checkbox', [2], 0)).toEqual([0, 2])
    expect(toggleBubble('checkbox', [0, 2], 0)).toEqual([2])
  })
})

describe('submitExam', () => {
  it('starts a qr_exam session, grades every item (blanks as skips), then finishes', async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = []
    const sb = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args })
        if (fn === 'start_quiz_session') return { data: 'sess', error: null }
        if (fn === 'grade_attempt') return { data: { is_correct: true }, error: null }
        return { data: { score: 1, accuracy: 1, attempts: 1 }, error: null }
      },
    }
    const res = await submitExam(sb, exam, { 1: [1] })
    expect(calls.map((c) => c.fn)).toEqual(['start_quiz_session', 'grade_attempt', 'grade_attempt', 'grade_attempt', 'finish_session'])
    expect(calls[0]!.args).toMatchObject({ p_quiz_id: 'quiz', p_mode: 'qr_exam' })
    expect(calls[1]!.args).toMatchObject({ p_session_id: 'sess', p_question_id: 'q1', p_selected_index: 1 })
    expect(res.items.map((i) => i.graded !== null)).toEqual([true, false, false])
  })

  it('grades sequentially, sending skips for blanks, and treats AlreadyAnswered as recorded', async () => {
    const calls: Record<string, unknown>[] = []
    let inFlight = 0
    let maxInFlight = 0
    const sb = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'start_quiz_session') return { data: 'sess', error: null }
        if (fn === 'finish_session') return { data: { score: 0, accuracy: null, attempts: 0 }, error: null }
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await Promise.resolve()
        calls.push(args)
        inFlight--
        if (args.p_question_id === 'q1') return { data: null, error: { message: 'Already answered' } }
        return { data: { is_correct: true }, error: null }
      },
    }
    const res = await submitExam(sb, exam, { 1: [0], 2: [1] })
    expect(maxInFlight).toBe(1)
    expect(calls.map((c) => c.p_question_id)).toEqual(['q1', 'q2', 'q3'])
    expect(calls[2]).toMatchObject({ p_is_skipped: true })
    expect(res.items.map((i) => i.graded !== null)).toEqual([false, true, false])
  })

  it('finishes the session when grading fails part-way', async () => {
    const fns: string[] = []
    const sb = {
      rpc: async (fn: string) => {
        fns.push(fn)
        if (fn === 'start_quiz_session') return { data: 'sess', error: null }
        if (fn === 'grade_attempt') return { data: null, error: { message: 'boom' } }
        return { data: { score: 0, accuracy: null, attempts: 0 }, error: null }
      },
    }
    await expect(submitExam(sb, exam, { 1: [0] })).rejects.toThrow('boom')
    expect(fns).toEqual(['start_quiz_session', 'grade_attempt', 'finish_session'])
  })

  it('fetchExam surfaces rpc errors', async () => {
    const sb = { rpc: async () => ({ data: null, error: { message: 'not found' } }) }
    await expect(fetchExam(sb, { e: E, h: H })).rejects.toThrow('not found')
  })
})

describe('qr boundary hardening', () => {
  const ok = { e: E, h: H }
  it('rejects malformed payloads', () => {
    const bad = [
      JSON.stringify({ e: 'not-a-uuid', h: H }),
      JSON.stringify({ e: E, h: H.slice(1) }),
      JSON.stringify({ e: E, h: H + '0' }),
      JSON.stringify({ e: E, h: 'zzzzzzzzzzzzzzzz' }),
      JSON.stringify({ e: E, h: H.toUpperCase() }),
      JSON.stringify({ e: 5, h: H }),
      JSON.stringify(ok) + 'junk',
      JSON.stringify({ e: E + 'a'.repeat(1_000_000), h: H }),
      'null', '[]', '"x"', '',
    ]
    for (const t of bad) expect(parseQrPayload(t), t.slice(0, 40)).toBeNull()
    expect(parseQrPayload(JSON.stringify(ok))).toEqual(ok)
  })
  it('multi-bubble checkbox maps to indices; blank maps to skipped', () => {
    expect(toAnswer('checkbox', [0, 2])).toEqual({ indices: [0, 2] })
    expect(toAnswer('checkbox', [])).toBeNull()
    expect(toAnswer('checkbox', undefined)).toBeNull()
    expect(toAnswer('mcq', [])).toBeNull()
    expect(toAnswer('sentence', '   ')).toBeNull()
  })
})
