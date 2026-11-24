import { PROMPT_TEMPLATE_VERSION, buildDiagramMessages, chatCompletion, diagramRequestSchema, parseMermaid, resolveProviders } from '@quiver/ai-aqg'
import { QUOTA_MSG, underQuota, type AqgDeps } from './aqg'

export type DiagramResult =
  | { ok: true; body: { mermaid: string; kept: number; dropped: number } }
  | { ok: false; status: 400 | 403 | 422 | 429 | 500 | 502; error: string }

const fail = (status: 400 | 403 | 422 | 429 | 500 | 502, error: string): DiagramResult => ({ ok: false, status, error })

/**
 * Suggests a source-grounded Mermaid diagram. Caller must be owner/editor of the reviewer's subject and the
 * source must belong to the same subject. The BYOK key arrives only as `byokKey` (header) and is used only
 * in the upstream Authorization header; it is never logged, stored or returned.
 */
export async function runDiagram(deps: AqgDeps, userId: string, raw: unknown, byokKey?: string): Promise<DiagramResult> {
  const { supabase } = deps
  const body = diagramRequestSchema.safeParse(raw)
  if (!body.success) return fail(400, 'Invalid request')
  const { reviewerId, sourceId, focus, byok } = body.data
  if (byok && !byokKey) return fail(400, 'Missing x-byok-key header')

  const [reviewer, source] = await Promise.all([
    supabase.from('reviewers').select('subject_id').eq('id', reviewerId).maybeSingle(),
    supabase.from('sources').select('subject_id').eq('id', sourceId).maybeSingle(),
  ])
  const subjectId = reviewer.data?.subject_id
  if (!subjectId || source.data?.subject_id !== subjectId) return fail(403, 'Forbidden')
  const { data: member } = await supabase.from('subject_members').select('role').eq('subject_id', subjectId).eq('user_id', userId).maybeSingle()
  if (member?.role !== 'owner' && member?.role !== 'editor') return fail(403, 'Forbidden')

  if (!byok && !(await underQuota(supabase, userId))) return fail(429, QUOTA_MSG)

  // shortcut: context is the source's first 3 pages (capped like /api/aqg's fallback); no retrieval, upgrade if diagrams miss later chapters.
  const { data: rows } = await supabase.from('source_pages').select('page_no, extracted_text').eq('source_id', sourceId).order('page_no').limit(3)
  const pages = (rows ?? []).map((p) => ({ pageNo: p.page_no, text: p.extracted_text.slice(0, 6000) }))
  if (!pages.length) return fail(400, 'Source has no text')

  let cfgs: ReturnType<typeof resolveProviders>
  try {
    cfgs = resolveProviders(deps.env, byok && { ...byok, apiKey: byokKey! })
  } catch {
    return fail(502, 'Diagram suggestion failed')
  }

  // Metering row first (fail closed), then the LLM call; shared-provider calls only.
  const runId = crypto.randomUUID()
  if (!byok) {
    const { provider = 'none', model = 'none' } = cfgs[0] ?? {}
    const { error } = await supabase.from('aqg_runs').insert({
      id: runId, quiz_id: null, user_id: userId, generation_version: `diagram:${provider}:${model}`,
      provider, model_id: model, prompt_template_version: PROMPT_TEMPLATE_VERSION,
      retrieved_chunk_ids: [], raw_context_excerpt: '', generated_count: 0, verified_count: 0, latency_ms: 0, status: 'ok',
    })
    if (error) return fail(500, 'Could not record AI usage')
  }

  let result: DiagramResult | null = null
  try {
    const { content } = await chatCompletion(cfgs, buildDiagramMessages({ focus, context: pages }), deps.fetch)
    const parsed = parseMermaid(content, pages)
    result = parsed ? { ok: true, body: parsed } : fail(422, 'The suggested diagram was not grounded in the source')
  } catch {
    // error text may embed provider details; return a generic failure
    result = fail(502, 'Diagram suggestion failed')
  }
  if (!result.ok && !byok) {
    const { error } = await supabase.from('aqg_runs').update({ status: 'error' }).eq('id', runId)
    if (error) console.error('diagram run status update failed', error.message)
  }
  return result
}
