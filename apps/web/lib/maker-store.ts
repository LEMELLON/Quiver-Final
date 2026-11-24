import type { createOperationalBrowserClient } from '@quiver/db/operational'
import type { OperationalDatabase } from '@quiver/db'
import type { Draft } from '@/components/maker/question-editor'
import type { MakerQuestion } from '@/components/maker/types'
import { keyArgs, type Converted } from './convert'

type Db = ReturnType<typeof createOperationalBrowserClient>

/** Stored choices for a draft: T/F is fixed, sentence has none. */
export const draftChoices = (d: Draft) => (d.type === 'true_false' ? ['True', 'False'] : d.type === 'sentence' ? [] : d.choices)

/** One atomic `save_question` RPC (question + variant + answer key). Returns an error message or null. */
export async function saveQuestion(sb: Db, q: MakerQuestion, d: Draft): Promise<string | null> {
  const { error } = await sb.rpc('save_question', {
    p_question_id: q.id,
    p_question: {
      tier: d.tier, source_page: d.source_page, target_term: d.target_term,
      source_snippet: d.source_snippet, question_snippet: d.question_snippet, answer_snippet: d.answer_snippet,
    },
    p_variant_id: q.variant.id,
    p_variant: { variant_type: d.type, stem_style: d.stem_style, question_text: d.stem, choices: draftChoices(d) },
    ...keyArgs(d.type, d.key),
  })
  return error ? `Save failed: ${error.message}` : null
}

// Explicit copy list: id, timestamps and revision must NOT be carried over.
const COPY_COLUMNS = 'quiz_id, section_id, source_id, source_page, source_snippet, question_snippet, answer_snippet, answer_page, answer_scope, definition_type, sense_id, target_term, tier, verification_status, verify_tier'

type QuestionRow = OperationalDatabase['public']['Tables']['questions']['Insert'] & { id: string }
type VariantRow = Pick<Converted, 'variant_type' | 'stem_style' | 'question_text' | 'choices'> & { id: string; question_id: string; is_default: true }

/** Inserts question -> variant -> answer key; deletes the question if a later step fails. Returns an error message or null. */
export async function createQuestion(
  sb: Db, question: QuestionRow, variant: VariantRow, key: ReturnType<typeof keyArgs>,
): Promise<string | null> {
  const q1 = await sb.from('questions').insert(question)
  const q2 = q1.error ? q1 : await sb.from('question_variants').insert(variant)
  const q3 = q2.error ? q2 : await sb.rpc('upsert_variant_answer_key', { p_variant_id: variant.id, ...key })
  if (!q3.error) return null
  if (!q1.error) {
    const del = await sb.from('questions').delete().eq('id', question.id)
    if (del.error) console.error('create rollback failed', del.error.message)
  }
  return q3.error.message
}

type Duplicated = { error: string } | { error?: undefined; id: string; variantId: string; tier: number; verification_status: string }

export async function duplicateQuestion(sb: Db, q: MakerQuestion, conv: Converted): Promise<Duplicated> {
  const { data: row, error } = await sb.from('questions').select(COPY_COLUMNS).eq('id', q.id).single()
  if (error) return { error: `Duplicate failed: ${error.message}` }
  const id = crypto.randomUUID()
  const variantId = crypto.randomUUID()
  const err = await createQuestion(
    sb,
    { ...row, id, sort_order: q.sort_order },
    {
      id: variantId, question_id: id, variant_type: conv.variant_type, stem_style: conv.stem_style,
      question_text: conv.question_text, choices: conv.choices, is_default: true,
    },
    keyArgs(conv.variant_type, conv.key),
  )
  if (err) return { error: `Duplicate failed: ${err}` }
  return { id, variantId, tier: row.tier, verification_status: row.verification_status }
}
