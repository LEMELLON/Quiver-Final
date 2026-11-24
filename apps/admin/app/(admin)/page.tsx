import Link from 'next/link'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createWarehouseServerClient } from '@quiver/db/warehouse'
import { audit } from '@/lib/audit'
import { requireAdmin } from '@/lib/require-admin'

async function logout() {
  'use server'
  await createWarehouseServerClient(await cookies()).auth.signOut()
  redirect('/login')
}

const pct = (n: number | null) => (n == null ? '-' : `${(n * 100).toFixed(1)}%`)
const num = (n: number | null, d = 0) => (n == null ? '-' : n.toFixed(d))
const Empty = ({ what }: { what: string }) => (
  <p className="text-sm text-gray-700">No {what} yet. Run the dw-sync workflow (Actions tab) or wait for the next 6-hourly run.</p>
)
const Err = ({ what }: { what: string }) => (
  <p role="alert" className="text-sm text-red-700">Could not load {what}. Reload the page to retry.</p>
)

export default async function AdminHome() {
  const supabase = await requireAdmin()
  await audit(supabase, 'view_dashboard', '/')
  const dw = supabase.schema('dw')
  const [features, velocity, versions, marks] = await Promise.all([
    dw.from('v_top_features').select('*').order('total_events', { ascending: false }).limit(20),
    dw.from('v_learner_velocity').select('*').order('week_start', { ascending: false }).limit(26),
    dw.from('v_aqg_version_progress').select('*').order('generation_version'),
    supabase.schema('admin_ops').from('dw_sync_watermarks').select('*').order('stream_name'),
  ])
  const topMax = Math.max(1, ...(features.data ?? []).map((f) => f.total_events ?? 0))
  const recent = velocity.data ?? [] // newest first, for the table
  const weeks = [...recent].reverse() // oldest first, for the chart

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 p-4 md:p-8">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold text-balance text-gray-900">Quiver data warehouse</h1>
        <form action={logout}>
          <button className="btn">Log out</button>
        </form>
      </header>

      <section className="card" aria-labelledby="features">
        <h2 id="features" className="mb-4 text-xl font-semibold text-gray-900">Most-used features (30 days)</h2>
        {features.error ? <Err what="features" /> : !features.data?.length ? <Empty what="feature events" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead><tr className="text-gray-700"><th className="py-2">Feature</th><th>Events</th><th>Learners</th><th className="w-1/3">Share</th></tr></thead>
              <tbody>
                {features.data.map((f) => (
                  <tr key={f.event_name} className="border-t border-gray-200">
                    <td className="py-2 font-medium text-gray-900">{f.event_name}</td>
                    <td>{f.total_events}</td>
                    <td>{f.unique_learners}</td>
                    <td><div className="h-3 rounded bg-blue-700" style={{ width: `${((f.total_events ?? 0) / topMax) * 100}%` }} role="img" aria-label={`${f.total_events} events`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="velocity">
        <h2 id="velocity" className="mb-4 text-xl font-semibold text-gray-900">Learner velocity by week</h2>
        {velocity.error ? <Err what="velocity" /> : !weeks.length ? <Empty what="learner activity" /> : (
          <>
            <svg viewBox="0 0 300 100" className="mb-4 h-32 w-full" role="img" aria-label={`Average accuracy per week over ${weeks.length} weeks, from ${pct(weeks[0].avg_accuracy)} to ${pct(weeks[weeks.length - 1].avg_accuracy)}`}>
              <line x1="24" y1="90" x2="296" y2="90" className="stroke-gray-400" />
              <line x1="24" y1="10" x2="24" y2="90" className="stroke-gray-400" />
              <text x="0" y="14" className="fill-gray-700 text-[8px]">100%</text>
              <text x="8" y="92" className="fill-gray-700 text-[8px]">0%</text>
              <text x="160" y="99" textAnchor="middle" className="fill-gray-700 text-[8px]">Week (oldest to newest)</text>
              <polyline fill="none" strokeWidth="2" className="stroke-blue-700" points={weeks.map((w, i) => `${24 + (i / Math.max(1, weeks.length - 1)) * 272},${90 - (w.avg_accuracy ?? 0) * 80}`).join(' ')} />
            </svg>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm tabular-nums">
                <thead><tr className="text-gray-700"><th className="py-2">Week</th><th>Learners</th><th>Attempts</th><th>Accuracy</th><th>Avg response (ms)</th><th>Weekly improvement</th></tr></thead>
                <tbody>
                  {recent.map((w) => (
                    <tr key={w.week_start} className="border-t border-gray-200">
                      <td className="py-2">{w.week_start}</td><td>{w.active_learners}</td><td>{w.total_attempts}</td><td>{pct(w.avg_accuracy)}</td><td>{num(w.avg_response_ms)}</td><td>{pct(w.avg_weekly_improvement)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="aqg">
        <h2 id="aqg" className="mb-4 text-xl font-semibold text-gray-900">AQG version progress</h2>
        {versions.error ? <Err what="AQG versions" /> : !versions.data?.length ? <Empty what="AQG runs" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead><tr className="text-gray-700"><th className="py-2">Version</th><th>Model</th><th>Runs</th><th>Verified</th><th>Acceptance</th><th>Edit distance</th><th>Student accuracy</th></tr></thead>
              <tbody>
                {versions.data.map((v) => (
                  <tr key={v.generation_version} className="border-t border-gray-200">
                    <td className="py-2"><Link className="font-medium text-blue-700 underline" href={`/aqg/${encodeURIComponent(v.generation_version ?? '')}`}>{v.generation_version}</Link></td>
                    <td>{v.provider}/{v.model_id}</td><td>{v.total_runs}</td><td>{pct(v.verification_rate)}</td><td>{pct(v.avg_acceptance_rate)}</td><td>{num(v.avg_edit_distance, 2)}</td><td>{pct(v.avg_student_accuracy)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="sync">
        <h2 id="sync" className="mb-4 text-xl font-semibold text-gray-900">Sync status</h2>
        {marks.error ? <Err what="sync status" /> : !marks.data?.length ? <Empty what="syncs" /> : (
          <ul className="grid gap-2 text-sm tabular-nums md:grid-cols-3">
            {marks.data.map((m) => (
              <li key={m.stream_name} className="rounded border border-gray-200 p-3">
                <p className="font-semibold text-gray-900">{m.stream_name}</p>
                <p className="text-gray-700">{Number(m.rows_ingested)} rows</p>
                <p className="text-gray-700">{m.last_synced_at ? new Date(m.last_synced_at).toISOString() : 'never'}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
