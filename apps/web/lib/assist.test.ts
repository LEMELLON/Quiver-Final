import { describe, expect, it } from 'vitest'
import type { AqgDeps } from './aqg'
import { runAssist } from './assist'

const U = '00000000-0000-4000-8000-000000000001'
const Q = '00000000-0000-4000-8000-000000000002'
const KEY = 'sk-secret-byok-key'
const body = { questionId: Q, kind: 'distractors', stem: 'The ___ is white', answer: 'Dog' }

function setup(opts: { role?: string; recentRuns?: number; llm?: string; llmFails?: boolean; insertFails?: boolean } = {}) {
  const inserts: { table: string; row: unknown }[] = []
  const updates: unknown[] = []
  const order: string[] = []
  const tables: Record<string, unknown> = {
    questions: { quiz_id: 'quiz', quizzes: { subject_id: 'subj' } }, subject_members: opts.role === 'none' ? null : { role: opts.role ?? 'editor' },
  }
  const supabase = {
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'gte']) chain[m] = () => chain
      chain.maybeSingle = async () => ({ data: tables[table] ?? null, error: null })
      chain.insert = async (row: unknown) => (order.push('insert'), inserts.push({ table, row }), { error: opts.insertFails ? { message: 'rls' } : null })
      chain.update = (row: unknown) => ({ eq: async () => (updates.push(row), { error: null }) })
      chain.then = (res: (v: unknown) => void) => res({ count: opts.recentRuns ?? 0, error: null })
      return chain
    },
  }
  const calls: { url: string; headers: Record<string, string>; body: string }[] = []
  const fetchMock = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    order.push('llm')
    calls.push({ url, headers: init.headers, body: init.body })
    if (opts.llmFails) return new Response('nope', { status: 500 })
    return Response.json({ choices: [{ message: { content: opts.llm ?? '{"distractors":["Cat","dog","Fox"]}' } }] })
  }) as unknown as typeof fetch
  const env = { AI_API_KEY: 'shared', AI_DEFAULT_MODEL: 'm', AI_PROVIDER_DEFAULT: 'openrouter' }
  return { deps: { supabase, fetch: fetchMock, env } as unknown as AqgDeps, inserts, calls, updates, order }
}

describe('runAssist', () => {
  it('returns distractors (answer filtered out); the BYOK key only travels in Authorization', async () => {
    const { deps, calls, inserts } = setup()
    const res = await runAssist(deps, U, { ...body, byok: { provider: 'deepseek' } }, KEY)
    expect(res).toEqual({ ok: true, body: { distractors: ['Cat', 'Fox'] } })
    expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(calls[0]!.body).not.toContain(KEY)
    expect(JSON.stringify(res) + JSON.stringify(inserts)).not.toContain(KEY)
    expect(inserts).toHaveLength(0) // BYOK is not metered
  })

  it('returns a scenario and meters shared-provider calls via aqg_runs', async () => {
    const { deps, inserts } = setup({ llm: '{"scenario":"A pet barks."}' })
    expect(await runAssist(deps, U, { ...body, kind: 'scenario' })).toEqual({ ok: true, body: { scenario: 'A pet barks.' } })
    expect(inserts.map((i) => i.table)).toEqual(['aqg_runs'])
  })

  it('writes the quota row before the LLM call, fails closed (500) if it cannot, and marks failures as error', async () => {
    const ok = setup()
    await runAssist(ok.deps, U, body)
    expect(ok.order).toEqual(['insert', 'llm'])
    const blocked = setup({ insertFails: true })
    expect(await runAssist(blocked.deps, U, body)).toMatchObject({ ok: false, status: 500 })
    expect(blocked.calls).toHaveLength(0)
    const bad = setup({ llmFails: true })
    expect(await runAssist(bad.deps, U, body)).toMatchObject({ status: 502 })
    expect(bad.updates).toEqual([{ status: 'error' }])
  })

  it('403 for viewers and non-members', async () => {
    expect(await runAssist(setup({ role: 'viewer' }).deps, U, body)).toMatchObject({ ok: false, status: 403 })
    expect(await runAssist(setup({ role: 'none' }).deps, U, body)).toMatchObject({ ok: false, status: 403 })
  })

  it('400 for invalid bodies and a missing BYOK header', async () => {
    const { deps, calls } = setup()
    for (const bad of [null, {}, { ...body, questionId: 'x' }, { ...body, kind: 'x' }, { ...body, answer: '' }, { ...body, byok: { provider: 'evil' } }]) {
      expect(await runAssist(deps, U, bad)).toMatchObject({ ok: false, status: 400 })
    }
    expect(await runAssist(deps, U, { ...body, byok: { provider: 'deepseek' } })).toMatchObject({ ok: false, status: 400 })
    expect(calls).toHaveLength(0)
  })

  it('429 over the shared quota before any LLM call; BYOK skips it', async () => {
    const { deps, calls } = setup({ recentRuns: 20 })
    expect(await runAssist(deps, U, body)).toMatchObject({ ok: false, status: 429 })
    expect(calls).toHaveLength(0)
    expect(await runAssist(deps, U, { ...body, byok: { provider: 'deepseek' } }, KEY)).toMatchObject({ ok: true })
  })

  it('generic 502 on provider failure or unparsable output, without leaking the key', async () => {
    const byok = { ...body, byok: { provider: 'deepseek' } }
    const failed = await runAssist(setup({ llmFails: true }).deps, U, byok, KEY)
    expect(failed).toEqual({ ok: false, status: 502, error: 'AI assist failed' })
    expect(await runAssist(setup({ llm: 'not json' }).deps, U, byok, KEY)).toMatchObject({ status: 502 })
    expect(JSON.stringify(failed)).not.toContain(KEY)
  })
})
