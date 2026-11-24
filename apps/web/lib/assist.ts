import { assistRequestSchema, buildAssistMessages, chatCompletion, parseAssist, resolveProviders, PROMPT_TEMPLATE_VERSION } from '@quiver/ai-aqg'
import { QUOTA_MSG, underQuota, type AqgDeps } from './aqg'

export type AssistResult =
  | { ok: true; body: { distractors: string[] } | { scenario: string } }
  | { ok: false; status: 400 | 403 | 429 | 500 | 502; error: string }

const fail = (status: 400 | 403 | 429 | 500 | 502, error: string): AssistResult => ({ ok: false, status, error })

/**
 * Optional AI assist for "Duplicate as". The caller must be an owner/editor of the question's subject.
 * The BYOK key arrives only as `byokKey` (header) and is used only in the Authorization header upstream.
 */
export async function runAssist(deps: AqgDeps, userId: string, raw: unknown, byokKey?: string): Promise<AssistResult> {
  const { supabase } = deps
  const body = assistRequestSchema.safeParse(raw)
  if (!body.success) return fail(400, 'Invalid request')
  const { questionId, kind, stem, answer, context, byok } = body.data
  if (byok && !byokKey) return fail(400, 'Missing x-byok-key header')

  const { data: question } = await supabase.from('questions').select('quiz_id, quizzes(subject_id)').eq('id', questionId).maybeSingle()
  const { data: member } = question?.quizzes
    ? await supabase.from('subject_members').select('role').eq('subject_id', question.quizzes.subject_id).eq('user_id', userId).maybeSingle()
    : { data: null }
  if (!question || member?.role !== 'owner' && member?.role !== 'editor') return fail(403, 'Forbidden')

  if (!byok && !(await underQuota(supabase, userId))) return fail(429, QUOTA_MSG)

  let cfgs: ReturnType<typeof resolveProviders>
  try {
    cfgs = resolveProviders(deps.env, byok && { ...byok, apiKey: byokKey! })
  } catch {
    return fail(502, 'AI assist failed')
  }

  // Shared-provider calls count against the hourly quota: write the row first so a failed write blocks the call.
  const runId = crypto.randomUUID()
  if (!byok) {
    const { provider = 'none', model = 'none' } = cfgs[0] ?? {}
    const { error } = await supabase.from('aqg_runs').insert({
      id: runId, quiz_id: question.quiz_id, user_id: userId, generation_version: `assist-${kind}:${provider}:${model}`,
      provider, model_id: model, prompt_template_version: PROMPT_TEMPLATE_VERSION,
      retrieved_chunk_ids: [], raw_context_excerpt: '', generated_count: 0, verified_count: 0, latency_ms: 0, status: 'ok',
    })
    if (error) return fail(500, 'Could not record AI usage')
  }

  try {
    const { content } = await chatCompletion(cfgs, buildAssistMessages({ kind, stem, answer, context }), deps.fetch)
    const parsed = parseAssist(kind, content, answer)
    if (parsed) return { ok: true, body: parsed }
  } catch {
    // error text may embed provider details; fall through to the generic failure
  }
  if (!byok) {
    const { error } = await supabase.from('aqg_runs').update({ status: 'error' }).eq('id', runId)
    if (error) console.error('assist run status update failed', error.message)
  }
  return fail(502, 'AI assist failed')
}
