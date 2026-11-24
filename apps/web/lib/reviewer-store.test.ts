import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeElement, payloadPatch, restack, type TrayQuestion } from './reviewer'
import { createReviewer, createSaver } from './reviewer-store'
import * as store from './reviewer-store'

const q: TrayQuestion = {
  id: 'q1', quizId: 'z', quizTitle: 'Quiz', term: 'Dog', type: 'mcq', stem: 'The ___', choices: ['Cat', 'Dog'], answer: 'Dog', snippets: ['s', 'q', 'a'],
}

/** Fake client recording every table op and rpc touched. */
function fake() {
  const ops: string[] = []
  const rpcs: string[] = []
  const done = { error: null }
  const sb = {
    rpc: async (fn: string) => (rpcs.push(fn), done),
    from: (table: string) => ({
      insert: async () => (ops.push(`insert ${table}`), done),
      update: () => ({ eq: async (_c: string, id: string) => (ops.push(`update ${table} ${id}`), done) }),
      delete: () => ({ eq: async (_c: string, id: string) => (ops.push(`delete ${table} ${id}`), done) }),
    }),
  }
  return { sb: sb as never, ops, rpcs }
}

afterEach(() => vi.useRealTimers())

describe('createSaver (copy-on-write)', () => {
  it('add, edit text, move, resize, restack and delete only touch reviewer_elements', async () => {
    vi.useFakeTimers()
    const { sb, ops, rpcs } = fake()
    const saver = createSaver(sb, (m) => { throw new Error(m) })
    const el = makeElement({ kind: 'question', q }, 'r1', 0, 0)
    saver.insert(el)
    saver.patch(el.id, payloadPatch(el, 'stem', 'Edited'))
    saver.patch(el.id, { x: 10, y: 20 })
    saver.patch(el.id, { w: 100, h: 50 })
    saver.patch(el.id, { z_index: restack([el], el.id, 'forward') })
    await vi.advanceTimersByTimeAsync(400)
    await saver.remove(el.id)
    expect(ops).toEqual([`insert reviewer_elements`, `update reviewer_elements ${el.id}`, `delete reviewer_elements ${el.id}`])
    expect(rpcs).toEqual([]) // never upsert_variant_answer_key / save_question
    expect(ops.join()).not.toMatch(/questions|question_variants/)
  })

  it('debounces: rapid patches become one UPDATE per element after 400ms', async () => {
    vi.useFakeTimers()
    const { sb, ops } = fake()
    const saver = createSaver(sb, () => {})
    for (let i = 0; i < 20; i++) saver.patch('a', { x: i })
    saver.patch('b', { y: 1 })
    await vi.advanceTimersByTimeAsync(399)
    expect(ops).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(ops.sort()).toEqual(['update reviewer_elements a', 'update reviewer_elements b'])
  })

  it('a deleted element is not saved afterwards', async () => {
    vi.useFakeTimers()
    const { sb, ops } = fake()
    const saver = createSaver(sb, () => {})
    saver.patch('a', { x: 1 })
    await saver.remove('a')
    await vi.advanceTimersByTimeAsync(500)
    expect(ops).toEqual(['delete reviewer_elements a'])
  })
})

describe('createReviewer', () => {
  it('inserts with a client id', async () => {
    const { sb, ops } = fake()
    const r = await createReviewer(sb, { subjectId: 's', ownerId: 'u', title: 'T' })
    expect('id' in r).toBe(true)
    expect(ops).toEqual(['insert reviewers'])
  })
})

describe('copy-on-write allow-list across EVERY reviewer-store export', () => {
  const ALLOWED = new Set(['reviewer_elements', 'reviewers'])
  // A chainable Proxy client: records every table and rpc touched, resolves any chain.
  function spy() {
    const tables: string[] = []
    const rpcs: string[] = []
    const chain: unknown = new Proxy(() => {}, {
      get: (_t, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: [], error: null }) : chain),
      apply: () => chain,
    })
    const sb = { from: (t: string) => (tables.push(t), chain), rpc: (f: string) => (rpcs.push(f), chain) }
    return { sb: sb as never, tables, rpcs }
  }

  it('every export is exercised here (add new ones to the map) and touches only reviewer tables, no rpc', async () => {
    vi.useFakeTimers()
    const { sb, tables, rpcs } = spy()
    const el = makeElement({ kind: 'question', q }, 'r1', 0, 0)
    const exercise: Record<string, () => Promise<unknown>> = {
      loadElements: () => store.loadElements(sb, 'r1'),
      createReviewer: () => store.createReviewer(sb, { subjectId: 's', ownerId: 'u', title: 'T' }),
      createSaver: async () => {
        const s = store.createSaver(sb, () => {})
        s.insert(el)
        s.patch(el.id, { x: 1, override_payload: { stem: 'e' } })
        await s.flush()
        await s.remove(el.id)
      },
    }
    const fns = Object.entries(store).filter(([, v]) => typeof v === 'function').map(([k]) => k)
    expect(fns.sort()).toEqual(Object.keys(exercise).sort())
    for (const k of fns) await exercise[k]!()
    expect(tables.length).toBeGreaterThan(0)
    for (const t of tables) expect(ALLOWED.has(t), `unexpected table ${t}`).toBe(true)
    expect(rpcs).toEqual([])
  })
})
