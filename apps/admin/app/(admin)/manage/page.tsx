import { createWarehouseServiceClient } from '@quiver/db/warehouse'
import { bridge } from '@/lib/bridge'
import { requireSuperadmin } from '@/lib/require-admin'
import { ConfirmForm } from './confirm-form'
import { deleteQuiz, deleteSubject, deleteUser, purgeTable, purgeUserHash } from './actions'

type Row = Record<string, string | null>
const TABLES = ['fact_question_attempts', 'fact_feature_events', 'fact_aqg_generations'] as const

async function load(action: string): Promise<{ rows: Row[]; failed: boolean }> {
  try {
    return { rows: await bridge<Row[]>(action), failed: false }
  } catch (e) {
    console.error(action, e)
    return { rows: [], failed: true }
  }
}

function Section({ title, cols, rows, failed, action }: { title: string; cols: string[]; rows: Row[]; failed: boolean; action: (fd: FormData) => Promise<void> }) {
  return (
    <section className="card" aria-label={title}>
      <h2 className="mb-4 text-xl font-semibold text-gray-900">{title}</h2>
      {failed ? <p role="alert" className="text-sm text-red-700">Could not load {title.toLowerCase()} from the bridge. Reload to retry.</p>
        : !rows.length ? <p className="text-sm text-gray-700">None.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead><tr className="text-gray-700">{cols.map((c) => <th key={c} className="py-2">{c}</th>)}<th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-gray-200">
                  {cols.map((c) => <td key={c} className="max-w-xs truncate py-2 text-gray-900">{r[c] ?? '-'}</td>)}
                  <td><ConfirmForm action={action} id={r.id!} meta={r.title ?? r.email ?? undefined} label={`delete ${r.title ?? r.email ?? r.id}`}>Delete</ConfirmForm></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default async function ManagePage() {
  await requireSuperadmin()
  const [users, subjects, quizzes] = await Promise.all([load('list_users'), load('list_subjects'), load('list_quizzes')])
  const { data: hashes } = await createWarehouseServiceClient().schema('dw').from('dim_users').select('user_hash').order('last_active_at', { ascending: false }).limit(50)

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 p-4 md:p-8">
      <h1 className="text-3xl font-bold text-balance text-gray-900">Manage data</h1>
      <p className="text-sm text-gray-700">Superadmin only. Deletions are permanent and audited.</p>
      <Section title="Operational users" cols={['email', 'created_at', 'last_sign_in_at']} {...users} action={deleteUser} />
      <Section title="Operational subjects" cols={['title', 'owner_id', 'created_at']} {...subjects} action={deleteSubject} />
      <Section title="Operational quizzes" cols={['title', 'subject_id', 'created_at']} {...quizzes} action={deleteQuiz} />

      <section className="card" aria-label="Warehouse purge">
        <h2 className="mb-4 text-xl font-semibold text-gray-900">Warehouse (Project 2)</h2>
        <ul className="mb-6 flex flex-col gap-2">
          {TABLES.map((t) => (
            <li key={t} className="flex items-center justify-between gap-4 text-sm">
              <code>dw.{t}</code>
              <ConfirmForm action={purgeTable} id={t} label={`purge all rows of dw.${t}`}>Purge</ConfirmForm>
            </li>
          ))}
        </ul>
        <h3 className="mb-2 font-semibold text-gray-900">Learners (hashed)</h3>
        {!hashes?.length ? <p className="text-sm text-gray-700">None.</p> : (
          <ul className="flex flex-col gap-2">
            {hashes.map((h) => (
              <li key={h.user_hash} className="flex items-center justify-between gap-4 text-sm">
                <code className="truncate">{h.user_hash}</code>
                <ConfirmForm action={purgeUserHash} id={h.user_hash} label={`purge all warehouse data for ${h.user_hash.slice(0, 8)}`}>Purge</ConfirmForm>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}
