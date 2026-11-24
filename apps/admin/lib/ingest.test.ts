import { describe, expect, it, vi } from 'vitest'
import { ingest } from './ingest'

const H = 'a'.repeat(64)
const U = '11111111-1111-4111-8111-111111111111'
const T = '2026-01-02T00:00:00Z'
const body = {
  attempts: [{ id: U, user_hash: H, subject_id: null, quiz_id: null, question_id: null, mode: 'exam', tier: 1, is_correct: true, is_skipped: false, time_ms: 5, occurred_at: T }],
  events: [{ id: U, user_hash: 'anon', subject_id: null, event_name: 'x', route: null, payload: {}, occurred_at: T }],
  subjects: [{ subject_id: U, title: 'S' }],
  aqgRuns: [{ aqg_run_id: U, generation_version: 'v1', provider: 'p', model_id: 'm', prompt_template_version: '1', context_excerpt: null, nlp_variables_json: [], generated_count: 1, verified_count: 1, avg_teacher_edit_distance: null, acceptance_rate: null, downstream_student_accuracy: null, latency_ms: 1, created_at: T }],
}

// Exact column sets of the dw tables (packages/db warehouse.types.ts Row); PostgREST rejects any other key.
const COLUMNS: Record<string, string[]> = {
  dim_subjects: ['subject_id', 'title'],
  dim_aqg_versions: ['generation_version', 'provider', 'model_id', 'prompt_template_version'],
  fact_question_attempts: ['id', 'user_hash', 'subject_id', 'quiz_id', 'question_id', 'mode', 'tier', 'is_correct', 'is_skipped', 'time_ms', 'occurred_at'],
  fact_feature_events: ['id', 'user_hash', 'subject_id', 'event_name', 'route', 'payload', 'occurred_at'],
  fact_aqg_generations: ['aqg_run_id', 'generation_version', 'provider', 'model_id', 'context_excerpt', 'nlp_variables_json', 'generated_count', 'verified_count', 'avg_teacher_edit_distance', 'acceptance_rate', 'downstream_student_accuracy', 'latency_ms', 'created_at'],
}

function fake() {
  const calls: string[] = []
  const marks = new Map<string, number>()
  const schema = (s: string) => ({
    from: (t: string) => ({
      upsert: async (rows: Array<Record<string, unknown>>) => {
        for (const r of rows) expect(Object.keys(r).sort(), `${t} columns`).toEqual([...COLUMNS[t]!].sort())
        calls.push(`${s}.${t}`)
        return { error: null }
      },
    }),
    rpc: async (n: string, args?: { p_rows: Array<Record<string, unknown>> }) => {
      calls.push(`${s}.rpc.${n}`)
      if (n === 'bump_watermarks') for (const r of args!.p_rows) marks.set(String(r.stream_name), (marks.get(String(r.stream_name)) ?? 0) + Number(r.n))
      return { error: null }
    },
  })
  return { supabase: { schema } as never, calls, marks }
}
const req = (b: unknown, h: Record<string, string> = { 'x-dw-sync-secret': 's' }) =>
  new Request('http://x/api/dw/ingest', { method: 'POST', headers: h, body: typeof b === 'string' ? b : JSON.stringify(b) })

describe('ingest', () => {
  it('rejects wrong/missing secret with 401', async () => {
    const f = fake()
    expect((await ingest(req(body, { 'x-dw-sync-secret': 'nope' }), { supabase: f.supabase, secret: 's' })).status).toBe(401)
    expect((await ingest(req(body, {}), { supabase: f.supabase, secret: 's' })).status).toBe(401)
    expect(f.calls).toEqual([])
  })
  it('rejects secret differing only in last char', async () => {
    const f = fake()
    expect((await ingest(req(body, { 'x-dw-sync-secret': 'secrex' }), { supabase: f.supabase, secret: 'secret' })).status).toBe(401)
    expect(f.calls).toEqual([])
  })
  it('413 just over 2MB, not 413 at exactly 2MB', async () => {
    const max = 2 * 1024 * 1024
    const pad = (n: number) => JSON.stringify({ ...body, pad: 'x'.repeat(n - JSON.stringify({ ...body, pad: '' }).length) })
    expect((await ingest(req(pad(max + 1)), { supabase: fake().supabase, secret: 's' })).status).toBe(413)
    expect((await ingest(req(pad(max)), { supabase: fake().supabase, secret: 's' })).status).toBe(200)
  })
  it('413 on multibyte body under 2M chars but over 2MB bytes', async () => {
    const text = JSON.stringify({ ...body, pad: 'é'.repeat(1.1 * 1024 * 1024) })
    expect(text.length).toBeLessThan(2 * 1024 * 1024)
    expect((await ingest(req(text), { supabase: fake().supabase, secret: 's' })).status).toBe(413)
  })
  it('fails closed with 500 when env secret missing', async () => {
    expect((await ingest(req(body), { supabase: fake().supabase, secret: undefined })).status).toBe(500)
  })
  it('413 on oversized body', async () => {
    expect((await ingest(req('x'.repeat(2 * 1024 * 1024 + 1)), { supabase: fake().supabase, secret: 's' })).status).toBe(413)
  })
  it('400 on invalid body without echo', async () => {
    const res = await ingest(req({ attempts: 'bad' }), { supabase: fake().supabase, secret: 's' })
    expect(res.status).toBe(400)
    expect(await res.text()).not.toContain('attempts')
    expect((await ingest(req('{nope'), { supabase: fake().supabase, secret: 's' })).status).toBe(400)
  })
  it('upserts dims before facts, refreshes, writes watermarks; re-ingest accumulates idempotently', async () => {
    const f = fake()
    const res = await ingest(req(body), { supabase: f.supabase, secret: 's' })
    expect(await res.json()).toEqual({ ok: true, ingested: { attempts: 1, events: 1, subjects: 1, aqgRuns: 1 } })
    const i = (c: string) => f.calls.indexOf(c)
    for (const d of ['dw.rpc.upsert_dim_users', 'dw.dim_subjects', 'dw.dim_aqg_versions'])
      for (const fact of ['dw.fact_question_attempts', 'dw.fact_feature_events', 'dw.fact_aqg_generations']) expect(i(d)).toBeLessThan(i(fact))
    expect(i('dw.rpc.refresh_learning_velocity')).toBeGreaterThan(i('dw.fact_aqg_generations'))
    expect(i('admin_ops.rpc.bump_watermarks')).toBeGreaterThan(i('dw.rpc.refresh_learning_velocity'))
    expect(f.marks.get('attempts')).toBe(1)
    expect((await ingest(req(body), { supabase: f.supabase, secret: 's' })).status).toBe(200)
    expect(f.marks.get('attempts')).toBe(2)
  })
  it('500 generic on db error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const supabase = { schema: () => ({ from: () => ({ upsert: async () => ({ error: new Error('secret detail') }) }), rpc: async () => ({ error: null }) }) } as never
    const res = await ingest(req(body), { supabase, secret: 's' })
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret detail')
  })
})
