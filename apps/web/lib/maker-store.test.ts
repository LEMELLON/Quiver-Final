import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Draft } from '@/components/maker/question-editor'
import type { MakerQuestion } from '@/components/maker/types'
import { convertVariant } from './convert'
import { createQuestion, duplicateQuestion, saveQuestion } from './maker-store'

const q = { id: 'q1', sort_order: 3, variant: { id: 'v1' } } as MakerQuestion
const d = {
  tier: 2, source_page: 1, target_term: 'Dog', source_snippet: 's', question_snippet: 'q', answer_snippet: 'a',
  type: 'mcq', stem_style: 'blank', stem: 'The ___ is white', choices: ['Cat', 'Dog'], key: { index: 1 },
} as Draft
const SRC = { id: 'q1', quiz_id: 'z', tier: 2, verification_status: 'verified' }

/** Fake client recording every call; `fail` names the step that returns an error. */
function fake(fail?: 'insertVariant' | 'rpc' | 'cleanup') {
  const log: string[] = []
  const rpcs: { fn: string; args: unknown }[] = []
  const err = { error: { message: 'boom' } }
  const sb = {
    rpc: async (fn: string, args: unknown) => (rpcs.push({ fn, args }), fail === 'rpc' || fail === 'cleanup' ? err : { error: null }),
    from: (table: string) => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: SRC, error: null }) }) }),
      insert: async () => (log.push(`insert ${table}`), table === 'question_variants' && fail === 'insertVariant' ? err : { error: null }),
      delete: () => ({ eq: async () => (log.push(`delete ${table}`), fail === 'cleanup' ? err : { error: null }) }),
    }),
  }
  return { sb: sb as never, log, rpcs }
}

afterEach(() => vi.restoreAllMocks())

describe('saveQuestion', () => {
  it('is a single save_question rpc call carrying the key args', async () => {
    const { sb, rpcs, log } = fake()
    expect(await saveQuestion(sb, q, d)).toBeNull()
    expect(log).toEqual([])
    expect(rpcs).toHaveLength(1)
    expect(rpcs[0]).toMatchObject({ fn: 'save_question', args: { p_question_id: 'q1', p_variant_id: 'v1', p_correct_answer_index: 1 } })
  })

  it('surfaces the rpc error', async () => {
    expect(await saveQuestion(fake('rpc').sb, q, d)).toBe('Save failed: boom')
  })
})

describe('duplicateQuestion', () => {
  const conv = convertVariant({ stem: d.stem, choices: d.choices, key: d.key, targetTerm: 'Dog', questionSnippet: '' }, 'checkbox')

  it('copies the question, variant and key', async () => {
    const { sb, log, rpcs } = fake()
    const r = await duplicateQuestion(sb, q, conv)
    expect(r).toMatchObject({ tier: 2, verification_status: 'verified' })
    expect(log).toEqual(['insert questions', 'insert question_variants'])
    expect(rpcs[0]).toMatchObject({ fn: 'upsert_variant_answer_key', args: { p_correct_answer_indices: [1] } })
  })

  it('deletes the new question when a later step fails', async () => {
    for (const f of ['insertVariant', 'rpc'] as const) {
      const { sb, log } = fake(f)
      expect(await duplicateQuestion(sb, q, conv)).toEqual({ error: 'Duplicate failed: boom' })
      expect(log.at(-1)).toBe('delete questions')
    }
  })

  it('logs a failed cleanup delete', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await duplicateQuestion(fake('cleanup').sb, q, conv)).toMatchObject({ error: expect.any(String) })
    expect(spy).toHaveBeenCalledWith('create rollback failed', 'boom')
  })
})

describe('createQuestion', () => {
  const key = { p_correct_answer_index: 0 } as never

  it('deletes the question and logs when both the key and the cleanup fail', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { sb, log } = fake('cleanup')
    expect(await createQuestion(sb, { id: 'n' } as never, { id: 'v' } as never, key)).toBe('boom')
    expect(log).toEqual(['insert questions', 'insert question_variants', 'delete questions'])
    expect(spy).toHaveBeenCalledWith('create rollback failed', 'boom')
  })
})
