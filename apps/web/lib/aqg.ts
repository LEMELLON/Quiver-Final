import {
  PROMPT_TEMPLATE_VERSION, assignSense, buildAqgMessages, buildDrafts, chatCompletion, parseJsonLoose, resolveProviders,
  type Byok, type ProviderId,
} from '@quiver/ai-aqg'
import type { createOperationalServerClient } from '@quiver/db/operational'

type Client = ReturnType<typeof createOperationalServerClient>

export type AqgInput = {
  quizId: string
  sourceId: string
  topic?: string
  count: number
  sectionId?: string
  byok?: { provider: ProviderId; model?: string; baseUrl?: string }
}
export type AqgDeps = { supabase: Client; fetch: typeof fetch; env: Record<string, string | undefined> }
export type AqgResult =
  | { ok: true; body: { runId: string; questionIds: string[]; verified: number; unverified: number } }
  | { ok: false; status: 400 | 403 | 429 | 500 | 502; error: string }

const HOURLY_QUOTA = 20 // runs/hour per user on the shared (non-BYOK) provider
const PROVIDERS: ProviderId[] = ['nvidia-nim', 'openrouter', 'deepseek', 'gemini', 'openai', 'custom-https']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
const optStr = (v: unknown, max: number) => v === undefined || str(v, max)

/** Boundary validation (zod is not a dependency of apps/web). Returns null when invalid. */
export function parseAqgInput(raw: unknown): AqgInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const b = raw as Record<string, unknown>
  const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
  if (!isUuid(b.quizId) || !isUuid(b.sourceId) || (b.sectionId !== undefined && !isUuid(b.sectionId))) return null
  if (!optStr(b.topic, 200)) return null
  if (!Number.isInteger(b.count) || (b.count as number) < 1 || (b.count as number) > 20) return null
  let byok: AqgInput['byok']
  if (b.byok !== undefined) {
    const k = b.byok as Record<string, unknown> | null
    if (typeof k !== 'object' || k === null || !PROVIDERS.includes(k.provider as ProviderId)) return null
    if (!optStr(k.model, 100) || !optStr(k.baseUrl, 300)) return null
    byok = { provider: k.provider as ProviderId, model: k.model as string | undefined, baseUrl: k.baseUrl as string | undefined }
  }
  return {
    quizId: b.quizId, sourceId: b.sourceId, count: b.count as number, byok,
    topic: b.topic as string | undefined, sectionId: b.sectionId as string | undefined,
  }
}

const fail = (status: 400 | 403 | 429 | 500 | 502, error: string): AqgResult => ({ ok: false, status, error })

type Context = { pageNo: number; text: string }

async function retrieve(supabase: Client, input: AqgInput, pages: Context[]) {
  const { data: emb } = await supabase.functions.invoke('embed-and-sync-dw', {
    body: { action: 'embed_query', text: input.topic?.trim() || 'key concepts' },
  })
  if (emb?.ok && Array.isArray(emb.embedding)) {
    const { data } = await supabase.rpc('match_source_chunks', {
      p_source_id: input.sourceId,
      p_query_embedding: JSON.stringify(emb.embedding),
      p_query_text: input.topic?.trim() || 'key concepts',
      p_match_count: Math.min(input.count * 3, 24),
    })
    if (data?.length) {
      const sorted = [...data].sort((a, b) => a.page_no - b.page_no)
      return { chunkIds: sorted.map((c) => c.id), context: sorted.map((c) => ({ pageNo: c.page_no, text: c.content })) }
    }
  }
  // shortcut: fallback uses only the first 3 pages (capped), no keyword retrieval; upgrade if embeddings are often unavailable.
  return { chunkIds: [] as string[], context: pages.slice(0, 3).map((p) => ({ pageNo: p.pageNo, text: p.text.slice(0, 6000) })) }
}

export async function runAqg(deps: AqgDeps, userId: string, input: AqgInput, byokKey?: string): Promise<AqgResult> {
  const { supabase } = deps
  const [quiz, source, member] = await Promise.all([
    supabase.from('quizzes').select('subject_id').eq('id', input.quizId).maybeSingle(),
    supabase.from('sources').select('subject_id').eq('id', input.sourceId).maybeSingle(),
    supabase.from('subject_members').select('subject_id, role').eq('user_id', userId),
  ])
  const subjectId = quiz.data?.subject_id
  if (!subjectId || source.data?.subject_id !== subjectId) return fail(403, 'Forbidden')
  const role = member.data?.find((m) => m.subject_id === subjectId)?.role
  if (role !== 'owner' && role !== 'editor') return fail(403, 'Forbidden')
  if (input.sectionId) {
    const { data } = await supabase.from('quiz_sections').select('id').eq('id', input.sectionId).eq('quiz_id', input.quizId).maybeSingle()
    if (!data) return fail(400, 'Unknown section')
  }
  if (input.byok && !byokKey) return fail(400, 'Missing x-byok-key header')
  if (!input.byok) {
    const { count } = await supabase.from('aqg_runs').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).gte('created_at', new Date(Date.now() - 3600_000).toISOString())
    if ((count ?? 0) >= HOURLY_QUOTA) return fail(429, 'Hourly AI limit reached; add your own key (BYOK) or retry later')
  }

  const { data: pageRows } = await supabase.from('source_pages').select('page_no, extracted_text').eq('source_id', input.sourceId).order('page_no')
  const pages = (pageRows ?? []).map((p) => ({ pageNo: p.page_no, text: p.extracted_text }))
  if (!pages.length) return fail(400, 'Source has no text')
  const { chunkIds, context } = await retrieve(supabase, input, pages)

  const runId = crypto.randomUUID()
  const t0 = Date.now()
  const run = (status: 'ok' | 'error', provider: string, model: string, generated: number, verified: number) =>
    supabase.from('aqg_runs').insert({
      id: runId, quiz_id: input.quizId, user_id: userId, generation_version: `${PROMPT_TEMPLATE_VERSION}:${provider}:${model}`,
      provider, model_id: model, prompt_template_version: PROMPT_TEMPLATE_VERSION, retrieved_chunk_ids: chunkIds,
      raw_context_excerpt: context.map((c) => c.text).join('\n').slice(0, 2000),
      generated_count: generated, verified_count: verified, latency_ms: Date.now() - t0, status,
    })

  let drafts: ReturnType<typeof buildDrafts>
  let provider = 'none'
  let model = 'none'
  try {
    const byok: Byok | undefined = input.byok && { ...input.byok, apiKey: byokKey! }
    const cfgs = resolveProviders(deps.env, byok)
    provider = cfgs[0]?.provider ?? 'none'
    model = cfgs[0]?.model ?? 'none'
    const { content, provider: used } = await chatCompletion(cfgs, buildAqgMessages({ topic: input.topic, count: input.count, context }), deps.fetch)
    provider = used.provider
    model = used.model
    drafts = buildDrafts(parseJsonLoose(content), pages, input.quizId)
  } catch {
    // Error text may embed provider details; log nothing and return a generic message.
    await run('error', provider, model, 0, 0)
    return fail(502, 'AI generation failed')
  }

  const verified = drafts.filter((d) => d.verification === 'verified').length
  const logged = await run('ok', provider, model, drafts.length, verified)
  if (logged.error) return fail(500, 'Could not save questions')

  const created: string[] = [] // pushed before insert so a half-written question is also rolled back
  try {
    const { data: last } = await supabase.from('questions').select('sort_order').eq('quiz_id', input.quizId).order('sort_order', { ascending: false }).limit(1)
    let sortOrder = (last?.[0]?.sort_order ?? -1) + 1
    const senses = new Map<string, { id: string; sense_cluster_id: number; canonical_definition: string }[]>()
    const questionIds: string[] = []

    for (const d of drafts) {
      const term = d.item.target_term.trim().toLowerCase()
      if (!senses.has(term)) {
        const { data } = await supabase.from('concept_senses').select('id, sense_cluster_id, canonical_definition').eq('subject_id', subjectId).eq('normalized_term', term)
        senses.set(term, data ?? [])
      }
      const existing = senses.get(term)!
      const pick = assignSense(existing, d.item.definition)
      let senseId: string
      if ('senseId' in pick) senseId = pick.senseId
      else {
        senseId = crypto.randomUUID()
        const row = { id: senseId, subject_id: subjectId, normalized_term: term, sense_cluster_id: pick.newClusterId, canonical_definition: d.item.definition }
        must(await supabase.from('concept_senses').insert(row))
        existing.push(row)
      }

      const questionId = crypto.randomUUID()
      created.push(questionId)
      const variantId = crypto.randomUUID()
      must(await supabase.from('questions').insert({
        id: questionId, quiz_id: input.quizId, section_id: input.sectionId ?? null, source_id: input.sourceId, sort_order: sortOrder++,
        source_page: d.item.source_page, target_term: d.item.target_term, source_snippet: d.item.source_snippet,
        question_snippet: d.item.question_snippet, answer_snippet: d.item.answer_snippet,
        verification_status: d.verification, sense_id: senseId,
      }))
      must(await supabase.from('question_variants').insert({
        id: variantId, question_id: questionId, variant_type: 'mcq', stem_style: d.stemStyle,
        question_text: d.stem, choices: d.choices, is_default: true,
      }))
      must(await supabase.rpc('upsert_variant_answer_key', { p_variant_id: variantId, p_correct_answer_index: d.correctIndex }))
      must(await supabase.from('question_nlp_variables').insert({ question_id: questionId, aqg_run_id: runId, sense_id: senseId, ...d.item.nlp }))
      questionIds.push(questionId)
    }
    return { ok: true, body: { runId, questionIds, verified, unverified: drafts.length - verified } }
  } catch {
    // Cascade removes variants, keys and NLP rows; then flag the run.
    const del = created.length ? await supabase.from('questions').delete().in('id', created) : null
    if (del?.error) console.error('aqg rollback failed', del.error.message)
    const upd = await supabase.from('aqg_runs').update({ status: 'error' }).eq('id', runId)
    if (upd.error) console.error('aqg run status update failed', upd.error.message)
    return fail(500, 'Could not save questions')
  }
}

function must(res: { error: { message: string } | null }) {
  if (res.error) throw new Error(res.error.message)
}
