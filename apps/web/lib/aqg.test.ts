import { describe, expect, it } from 'vitest'
import { parseAqgInput, runAqg, type AqgDeps } from './aqg'

const U = '00000000-0000-4000-8000-000000000001'
const QUIZ = '00000000-0000-4000-8000-000000000002'
const SRC = '00000000-0000-4000-8000-000000000003'
const SUBJ = '00000000-0000-4000-8000-000000000004'
const KEY = 'sk-secret-byok-key'

const item = {
  target_term: 'Dog', definition: 'a domesticated canine animal', source_page: 1,
  source_snippet: 'The Dog is white', question_snippet: 'The Dog', answer_snippet: 'Dog',
  distractors: ['Cat', 'Bird', 'Fish'],
  nlp: { subject_phrase: 'The Dog', verb_predicate: 'is', object_complement: 'white', modifiers: [], discourse_relation: null, entity_type: 'animal', salience_score: 0.9 },
}

type Write = { table: string; op: string; row: unknown }

function setup(opts: { llmFails?: boolean; role?: string; otherSubject?: boolean; recentRuns?: number; failVariantNo?: number; items?: unknown[] } = {}) {
  let variantInserts = 0
  const writes: Write[] = []
  const rpcs: { fn: string; args: unknown }[] = []
  const tables: Record<string, unknown> = {
    quizzes: { subject_id: SUBJ },
    sources: { subject_id: opts.otherSubject ? 'other' : SUBJ },
    subject_members: [{ subject_id: SUBJ, role: opts.role ?? 'editor' }],
    source_pages: [{ page_no: 1, extracted_text: 'The Dog is white. The cat is black.' }],
    questions: [{ sort_order: 4 }],
    concept_senses: [],
  }
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order', 'limit', 'gte']) chain[m] = () => chain
    chain.maybeSingle = async () => ({ data: tables[table] ?? null, error: null })
    chain.insert = async (row: unknown) => {
      writes.push({ table, op: 'insert', row })
      return { error: table === 'question_variants' && ++variantInserts === opts.failVariantNo ? { message: 'boom' } : null }
    }
    chain.delete = () => (writes.push({ table, op: 'delete', row: null }), { in: async (_c: string, ids: string[]) => (writes.push({ table, op: 'delete-in', row: ids }), { error: null }) })
    chain.update = (row: unknown) => (writes.push({ table, op: 'update', row }), chain)
    chain.then = (res: (v: unknown) => void) => res({ data: tables[table], count: opts.recentRuns ?? 0, error: null })
    return chain
  }
  const supabase = {
    from,
    rpc: async (fn: string, args: unknown) => {
      rpcs.push({ fn, args })
      return { data: fn === 'match_source_chunks' ? [{ id: 'c1', page_no: 1, content: 'The Dog is white.' }] : null, error: null }
    },
    functions: { invoke: async () => ({ data: { ok: true, embedding: [0.1, 0.2] }, error: null }) },
  }
  const llmCalls: { url: string; headers: Record<string, string> }[] = []
  const fetchMock = (async (url: string, init: { headers: Record<string, string> }) => {
    llmCalls.push({ url, headers: init.headers })
    if (opts.llmFails) return new Response('nope', { status: 500 })
    return Response.json({ choices: [{ message: { content: JSON.stringify({ items: opts.items ?? [item] }) } }] })
  }) as unknown as typeof fetch
  const deps = { supabase, fetch: fetchMock, env: {} } as unknown as AqgDeps
  return { deps, writes, rpcs, llmCalls }
}

const input = { quizId: QUIZ, sourceId: SRC, count: 3, byok: { provider: 'deepseek' as const } }

describe('runAqg', () => {
  it('generates, persists, and never leaks the BYOK key or answer key', async () => {
    const { deps, writes, rpcs, llmCalls } = setup()
    const res = await runAqg(deps, U, input, KEY)
    if (!res.ok) throw new Error(res.error)

    expect(llmCalls[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(JSON.stringify(res.body)).not.toContain(KEY)
    expect(Object.keys(res.body).sort()).toEqual(['questionIds', 'runId', 'unverified', 'verified'])
    expect(res.body).toMatchObject({ verified: 1, unverified: 0 })
    expect(JSON.stringify(writes) + JSON.stringify(rpcs)).not.toContain(KEY)

    const variant = writes.find((w) => w.table === 'question_variants')!.row as { question_text: string; choices: string[] }
    expect(variant.question_text).toBe('The ___ is white')
    const question = writes.find((w) => w.table === 'questions')!.row as Record<string, unknown>
    expect(question.sort_order).toBe(5)
    const nlp = writes.find((w) => w.table === 'question_nlp_variables')!.row as { generated_stem: string }
    expect(nlp.generated_stem).toBe(variant.question_text)
    expect(JSON.stringify(writes.filter((w) => w.table !== 'question_variants'))).not.toContain('correct')

    const key = rpcs.find((r) => r.fn === 'upsert_variant_answer_key')!.args as { p_correct_answer_index: number }
    expect(variant.choices[key.p_correct_answer_index]).toBe('Dog')

    const run = writes.find((w) => w.table === 'aqg_runs')!.row as Record<string, unknown>
    expect(run).toMatchObject({ status: 'ok', generated_count: 1, verified_count: 1, retrieved_chunk_ids: ['c1'], generation_version: 'aqg-v1:deepseek:deepseek-chat' })
    expect(writes.some((w) => w.table === 'concept_senses')).toBe(true)
  })

  it('logs an error run and returns a generic 502 when the LLM fails', async () => {
    const { deps, writes } = setup({ llmFails: true })
    const res = await runAqg(deps, U, input, KEY)
    expect(res).toEqual({ ok: false, status: 502, error: 'AI generation failed' })
    expect(writes.filter((w) => w.table === 'aqg_runs').map((w) => (w.row as { status: string }).status)).toEqual(['error'])
    expect(writes.some((w) => w.table === 'questions')).toBe(false)
    expect(JSON.stringify(writes)).not.toContain(KEY)
  })

  it('rolls back the questions of this run and flags the run when persistence fails mid-loop', async () => {
    const cat = { ...item, target_term: 'cat', definition: 'a small feline animal', source_snippet: 'The cat is black', question_snippet: 'The cat', answer_snippet: 'cat', distractors: ['Dog', 'Bird', 'Fish'] }
    const { deps, writes } = setup({ failVariantNo: 2, items: [item, cat] })
    expect(await runAqg(deps, U, input, KEY)).toEqual({ ok: false, status: 500, error: 'Could not save questions' })
    const inserted = writes.filter((w) => w.table === 'questions' && w.op === 'insert').map((w) => (w.row as { id: string }).id)
    const deleted = writes.find((w) => w.op === 'delete-in')!.row
    expect(inserted).toHaveLength(2)
    expect(deleted).toEqual(inserted)
    expect(writes.at(-1)).toMatchObject({ table: 'aqg_runs', op: 'update', row: { status: 'error' } })
  })

  it('returns 429 over the hourly quota before calling the LLM, but BYOK skips the quota', async () => {
    const { deps, llmCalls } = setup({ recentRuns: 20 })
    const shared = { quizId: QUIZ, sourceId: SRC, count: 3 }
    expect(await runAqg(deps, U, shared)).toMatchObject({ ok: false, status: 429 })
    expect(llmCalls).toHaveLength(0)
    expect(await runAqg(deps, U, input, KEY)).toMatchObject({ ok: true })
  })

  it('rejects viewers and cross-subject sources with 403', async () => {
    expect(await runAqg(setup({ role: 'viewer' }).deps, U, input, KEY)).toMatchObject({ ok: false, status: 403 })
    expect(await runAqg(setup({ otherSubject: true }).deps, U, input, KEY)).toMatchObject({ ok: false, status: 403 })
  })
})

describe('parseAqgInput', () => {
  it('accepts valid and rejects invalid bodies', () => {
    expect(parseAqgInput({ quizId: QUIZ, sourceId: SRC, count: 5 })).toMatchObject({ count: 5 })
    expect(parseAqgInput({ quizId: QUIZ, sourceId: SRC, count: 21 })).toBeNull()
    expect(parseAqgInput({ quizId: 'x', sourceId: SRC, count: 5 })).toBeNull()
    expect(parseAqgInput({ quizId: QUIZ, sourceId: SRC, count: 5, byok: { provider: 'evil' } })).toBeNull()
    expect(parseAqgInput({ quizId: QUIZ, sourceId: SRC, count: 5, topic: 'x'.repeat(201) })).toBeNull()
  })
  it('rejects non-integer/string count, oversized byok fields; drops unknown fields (no apiKey passthrough)', () => {
    const base = { quizId: QUIZ, sourceId: SRC }
    expect(parseAqgInput({ ...base, count: 2.5 })).toBeNull()
    expect(parseAqgInput({ ...base, count: '5' })).toBeNull()
    expect(parseAqgInput({ ...base, count: 0 })).toBeNull()
    expect(parseAqgInput({ ...base, count: 5, byok: { provider: 'openai', model: 'm'.repeat(101) } })).toBeNull()
    expect(parseAqgInput({ ...base, count: 5, byok: { provider: 'custom-https', baseUrl: 'h'.repeat(301) } })).toBeNull()
    expect(parseAqgInput({ ...base, count: 5, byok: null })).toBeNull()
    expect(parseAqgInput({ ...base, count: 5, admin: true })).not.toHaveProperty('admin')
    // The shared schema is strict on byok, so a body-borne apiKey is rejected outright.
    expect(parseAqgInput({ ...base, count: 5, byok: { provider: 'openai', apiKey: KEY } })).toBeNull()
  })
})
