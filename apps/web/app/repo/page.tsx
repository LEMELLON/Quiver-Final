import Link from 'next/link'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { createSubject } from './actions'

export default async function Repo({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: memberships } = await supabase
    .from('subject_members')
    .select('role, subjects(id, title, description)')
    .eq('user_id', user.id)

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-bold text-balance">Your subjects</h1>

      {memberships?.length ? (
        <ul className="grid gap-4 sm:grid-cols-2">
          {memberships.map(({ role, subjects: s }) =>
            s && (
              <li key={s.id} className="card">
                <Link href={`/repo/subjects/${s.id}`} className="text-xl font-semibold text-blue-700 underline">{s.title}</Link>
                <p className="mt-1 text-sm text-gray-700">Role: {role}</p>
                {s.description && <p className="mt-2 line-clamp-2 text-sm text-pretty text-gray-700">{s.description}</p>}
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="text-gray-700">No subjects yet. Create your first one below.</p>
      )}

      <form action={createSubject} className="card space-y-4">
        <h2 className="text-xl font-semibold">New subject</h2>
        <div>
          <label htmlFor="title" className="mb-1 block text-sm font-medium">Title</label>
          <input id="title" name="title" required maxLength={120} className="input" />
        </div>
        <div>
          <label htmlFor="description" className="mb-1 block text-sm font-medium">Description (optional)</label>
          <textarea id="description" name="description" maxLength={2000} rows={3} className="input" />
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error.slice(0, 200)}</p>}
        <button className="btn">Create subject</button>
      </form>
    </div>
  )
}
