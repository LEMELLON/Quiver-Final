import { describe, expect, it } from 'vitest'
import type { AqgDeps } from './aqg'
import { runDiagram } from './reviewer-diagram'

const U = '00000000-0000-4000-8000-000000000001'
const R = '00000000-0000-4000-8000-000000000002'
const S = '00000000-0000-4000-8000-000000000003'
const KEY = 'sk-secret-byok-key'
const body = { reviewerId: R, sourceId: S }
const PAGES = [{ page_no: 1, extracted_text: 'Mitosis leads to Cytokinesis. Cells divide.' }]
const GOOD = JSON.stringify({ mermaid: 'flowchart TD\nA["Mitosis"] --> B["Cytokinesis"]' })

function setup(opts: { role?: string; recentRuns?: number; llm?: string; sourceSubject?: string; insertFails?: boolean } = {}) {
  const inserts: { table: string; row: unknown }[] = []
  const order: string[] = []
  const rows: Record<string, unknown> = {
    reviewers: { subject_id: 'subj' }, sources: { subject_id: opts.sourceSubject ?? 'subj' },
    subject_members: opts.role === 'none' ? null : { role: opts.role ?? 'editor' },
  }
  const supabase = {
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'gte', 'order', 'limit']) chain[m] = () => chain
      chain.maybeSingle = async () => ({ data: rows[table] ?? null, error: null })
      chain.insert = async (row: unknown) => (order.push('insert'), inserts.push({ table, row }), { error: opts.insertFails ? { message: 'rls' } : null })
      chain.update = () => ({ eq: async () => ({ error: null }) })
      chain.then = (res: (v: unknown) => void) => res(table === 'source_pages' ? { data: PAGES, error: null } : { count: opts.recentRuns ?? 0, error: null })
      return chain
    },
  }
  const calls: { headers: Record<string, string>; body: string }[] = []
  const fetchMock = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    order.push('llm')
    calls.push(init)
    return Response.json({ choices: [{ message: { content: opts.llm ?? GOOD } }] })
  }) as unknown as typeof fetch
  const env = { AI_API_KEY: 'shared', AI_DEFAULT_MODEL: 'm', AI_PROVIDER_DEFAULT: 'openrouter' }
  return { deps: { supabase, fetch: fetchMock, env } as unknown as AqgDeps, inserts, calls, order }
}

describe('runDiagram', () => {
  it('rejects non-editors and cross-subject sources with 403 before any LLM call', async () => {
    for (const o of [{ role: 'viewer' }, { role: 'none' }, { sourceSubject: 'other' }]) {
      const s = setup(o)
      expect(await runDiagram(s.deps, U, body)).toMatchObject({ ok: false, status: 403 })
      expect(s.calls).toHaveLength(0)
    }
  })

  it('BYOK key travels only in the Authorization header and is not metered', async () => {
    const s = setup()
    const res = await runDiagram(s.deps, U, { ...body, byok: { provider: 'deepseek' } }, KEY)
    expect(res).toMatchObject({ ok: true, body: { kept: 2, dropped: 0 } })
    expect(s.calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(s.calls[0]!.body).not.toContain(KEY)
    expect(JSON.stringify(res) + JSON.stringify(s.inserts)).not.toContain(KEY)
    expect(s.inserts).toHaveLength(0)
  })

  it('writes the quota row before the LLM call, and 429s over quota', async () => {
    const ok = setup()
    await runDiagram(ok.deps, U, body)
    expect(ok.order).toEqual(['insert', 'llm'])
    expect(ok.inserts[0]!.table).toBe('aqg_runs')
    const over = setup({ recentRuns: 20 })
    expect(await runDiagram(over.deps, U, body)).toMatchObject({ ok: false, status: 429 })
    const blocked = setup({ insertFails: true })
    expect(await runDiagram(blocked.deps, U, body)).toMatchObject({ ok: false, status: 500 })
    expect(blocked.calls).toHaveLength(0)
  })

  it('returns 422 for an ungrounded diagram', async () => {
    const s = setup({ llm: JSON.stringify({ mermaid: 'flowchart TD\nA["Photosynthesis"] --> B["Chloroplast"]' }) })
    expect(await runDiagram(s.deps, U, body)).toMatchObject({ ok: false, status: 422 })
  })

  it('400s on a malformed body', async () => {
    expect(await runDiagram(setup().deps, U, { reviewerId: 'x' })).toMatchObject({ ok: false, status: 400 })
  })
})
