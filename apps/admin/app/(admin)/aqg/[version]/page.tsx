import Link from 'next/link'
import { notFound } from 'next/navigation'
import { audit } from '@/lib/audit'
import { requireAdmin } from '@/lib/require-admin'
import { parseVersionParam } from '@/lib/version-param'

const PAGE = 25
const pct = (n: number | null) => (n == null ? '-' : `${(n * 100).toFixed(1)}%`)

export default async function AqgInspector({ params, searchParams }: { params: Promise<{ version: string }>; searchParams: Promise<{ page?: string }> }) {
  const supabase = await requireAdmin()
  const version = parseVersionParam((await params).version)
  if (!version) notFound()
  const raw = (await searchParams).page
  const page = raw === undefined ? 1 : Number(raw)
  if (!Number.isInteger(page) || page < 1 || page > 10000) notFound()
  await audit(supabase, 'view_aqg_inspector', version)
  const dw = supabase.schema('dw')
  const [summary, runs] = await Promise.all([
    dw.from('v_aqg_version_progress').select('*').eq('generation_version', version).maybeSingle(),
    dw.from('fact_aqg_generations').select('*', { count: 'exact' }).eq('generation_version', version).order('created_at', { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1),
  ])
  const pages = Math.max(1, Math.ceil((runs.count ?? 0) / PAGE))
  const href = (p: number) => `/aqg/${encodeURIComponent(version)}?page=${p}`

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-4 md:p-8">
      <Link href="/" className="text-sm text-blue-700 underline">Back to dashboard</Link>
      <h1 className="text-3xl font-bold text-balance text-gray-900">AQG version {version}</h1>
      {summary.data && (
        <p className="text-sm text-gray-700 tabular-nums">
          {summary.data.provider}/{summary.data.model_id} - template {summary.data.prompt_template_version} - {summary.data.total_runs} runs, {summary.data.total_generated} generated, {pct(summary.data.verification_rate)} verified, acceptance {pct(summary.data.avg_acceptance_rate)}, student accuracy {pct(summary.data.avg_student_accuracy)}
        </p>
      )}
      {runs.error ? <p role="alert" className="text-sm text-red-700">Could not load generations. Reload the page to retry.</p> : !runs.data?.length ? (
        <p className="card text-sm text-gray-700">No generations for this version. <Link href="/" className="text-blue-700 underline">Return to the dashboard</Link>.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {runs.data.map((r) => (
            <li key={r.aqg_run_id} className="card text-sm tabular-nums">
              <p className="font-semibold text-gray-900">{new Date(r.created_at).toISOString()} - {r.provider}/{r.model_id}</p>
              <p className="text-gray-700">
                {r.generated_count} generated, {r.verified_count} verified - acceptance {pct(r.acceptance_rate)} - edit distance {r.avg_teacher_edit_distance?.toFixed(2) ?? '-'} - student accuracy {pct(r.downstream_student_accuracy)} - {r.latency_ms ?? '-'} ms
              </p>
              <details className="mt-2">
                <summary className="cursor-pointer font-medium text-blue-700">Context excerpt</summary>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-gray-100 p-3 text-gray-900">{r.context_excerpt ?? '(none)'}</pre>
              </details>
              <details className="mt-2">
                <summary className="cursor-pointer font-medium text-blue-700">NLP variables</summary>
                <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-gray-100 p-3 text-gray-900">{JSON.stringify(r.nlp_variables_json, null, 2)}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
      <nav className="flex items-center gap-4 text-sm tabular-nums" aria-label="Pagination">
        {page > 1 && <Link className="btn" href={href(page - 1)}>Previous</Link>}
        <span className="text-gray-700">Page {page} of {pages}</span>
        {page < pages && <Link className="btn" href={href(page + 1)}>Next</Link>}
      </nav>
    </main>
  )
}
