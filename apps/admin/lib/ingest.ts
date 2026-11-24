import { createHash, timingSafeEqual } from 'node:crypto'
import { dwIngestSchema } from '@quiver/db'
import type { createWarehouseServiceClient } from '@quiver/db/warehouse'

type Warehouse = ReturnType<typeof createWarehouseServiceClient>
const MAX_BYTES = 2 * 1024 * 1024

const digest = (s: string) => createHash('sha256').update(s).digest()
const json = (body: object, status: number) => Response.json(body, { status })

// Hashing both sides gives equal-length buffers, so timingSafeEqual never throws or leaks length.
function secretMatches(given: string | null, expected: string) {
  return timingSafeEqual(digest(given ?? ''), digest(expected))
}

export async function ingest(req: Request, { supabase, secret }: { supabase: Warehouse; secret: string | undefined }) {
  if (!secret) return json({ ok: false, error: 'Not configured' }, 500)
  if (!secretMatches(req.headers.get('x-dw-sync-secret'), secret)) return json({ ok: false, error: 'Unauthorized' }, 401)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return json({ ok: false, error: 'Too large' }, 413)
  const text = await req.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) return json({ ok: false, error: 'Too large' }, 413)

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return json({ ok: false, error: 'Invalid body' }, 400)
  }
  const parsed = dwIngestSchema.safeParse(raw)
  if (!parsed.success) return json({ ok: false, error: 'Invalid body' }, 400)
  const { attempts, events, subjects, aqgRuns } = parsed.data

  try {
    const dw = supabase.schema('dw')
    const ops = supabase.schema('admin_ops')
    const check = (r: { error: unknown }) => {
      if (r.error) throw r.error
    }

    // last_active_at = newest occurred_at per user; the RPC keeps GREATEST on conflict and leaves first_seen_at alone.
    const lastActive = new Map<string, string>()
    for (const r of [...attempts, ...events]) {
      const prev = lastActive.get(r.user_hash)
      if (!prev || r.occurred_at > prev) lastActive.set(r.user_hash, r.occurred_at)
    }
    const versions = new Map(aqgRuns.map((r) => [r.generation_version, r]))

    // Dimensions first: facts have FKs into them.
    if (lastActive.size)
      check(await dw.rpc('upsert_dim_users', { p_rows: [...lastActive].map(([user_hash, last_active_at]) => ({ user_hash, last_active_at })) }))
    if (subjects.length) check(await dw.from('dim_subjects').upsert(subjects, { onConflict: 'subject_id' }))
    if (versions.size)
      check(
        await dw.from('dim_aqg_versions').upsert(
          [...versions.values()].map((r) => ({
            generation_version: r.generation_version,
            provider: r.provider,
            model_id: r.model_id,
            prompt_template_version: r.prompt_template_version,
          })),
          { onConflict: 'generation_version' },
        ),
      )

    if (attempts.length) check(await dw.from('fact_question_attempts').upsert(attempts, { onConflict: 'id' }))
    if (events.length) check(await dw.from('fact_feature_events').upsert(events as never, { onConflict: 'id' }))
    if (aqgRuns.length) {
      // Explicit columns: PostgREST rejects unknown keys (even undefined-valued); prompt_template_version lives on dim_aqg_versions.
      const rows = aqgRuns.map((r) => ({
        aqg_run_id: r.aqg_run_id,
        generation_version: r.generation_version,
        provider: r.provider,
        model_id: r.model_id,
        context_excerpt: r.context_excerpt,
        nlp_variables_json: r.nlp_variables_json,
        generated_count: r.generated_count,
        verified_count: r.verified_count,
        avg_teacher_edit_distance: r.avg_teacher_edit_distance,
        acceptance_rate: r.acceptance_rate,
        downstream_student_accuracy: r.downstream_student_accuracy,
        latency_ms: r.latency_ms,
        created_at: r.created_at,
      }))
      check(await dw.from('fact_aqg_generations').upsert(rows as never, { onConflict: 'aqg_run_id' }))
    }

    check(await dw.rpc('refresh_learning_velocity'))

    const streams = { attempts: attempts.length, events: events.length, aqg_runs: aqgRuns.length }
    check(await ops.rpc('bump_watermarks', { p_rows: Object.entries(streams).map(([stream_name, n]) => ({ stream_name, n })) }))
    return json({ ok: true, ingested: { attempts: attempts.length, events: events.length, subjects: subjects.length, aqgRuns: aqgRuns.length } }, 200)
  } catch (e) {
    console.error('dw ingest failed', e)
    return json({ ok: false, error: 'Ingest failed' }, 500)
  }
}
