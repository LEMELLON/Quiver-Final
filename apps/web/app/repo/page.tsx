import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowRight, BookOpen, Plus } from 'lucide-react'
import { db } from '@/lib/db'
import { createSubject } from './actions'

const ROLE_BADGE: Record<string, string> = {
  owner: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  editor: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  viewer: 'bg-slate-100 text-slate-700 ring-slate-600/20',
}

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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Your subjects</h1>
          <p className="text-sm text-slate-600">Organize sources, build quizzes, review flashcards, and track mastery.</p>
        </div>
      </div>

      {memberships?.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {memberships.map(({ role, subjects: s }) =>
            s && (
              <li key={s.id} className="group card relative flex flex-col justify-between overflow-hidden transition hover:border-indigo-300 hover:shadow-md">
                <div className="absolute inset-x-0 top-0 h-1 bg-indigo-600" />
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="inline-flex size-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                      <BookOpen className="size-4" />
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${ROLE_BADGE[role] ?? ROLE_BADGE.viewer}`}>
                      Role: {role}
                    </span>
                  </div>
                  <Link href={`/repo/subjects/${s.id}`} className="mt-3 block text-lg font-semibold text-slate-900 group-hover:text-indigo-700">
                    {s.title}
                  </Link>
                  {s.description && <p className="mt-1.5 line-clamp-2 text-sm text-pretty text-slate-600">{s.description}</p>}
                </div>
                <Link href={`/repo/subjects/${s.id}`} className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 group-hover:gap-1.5">
                  Open subject <ArrowRight className="size-3.5" />
                </Link>
              </li>
            ),
          )}
        </ul>
      ) : (
        <div className="card border-dashed text-center text-sm text-slate-600">
          No subjects yet. Create your first one below to upload PDFs, slides, or notes.
        </div>
      )}

      <form action={createSubject} className="card space-y-4">
        <div className="flex items-center gap-2">
          <Plus className="size-5 text-indigo-600" />
          <h2 className="text-lg font-semibold text-slate-900">New subject</h2>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="title" className="mb-1 block text-sm font-medium text-slate-700">Title</label>
            <input id="title" name="title" required maxLength={120} placeholder="e.g. Cell Biology 101" className="input" />
          </div>
          <div>
            <label htmlFor="description" className="mb-1 block text-sm font-medium text-slate-700">Description (optional)</label>
            <input id="description" name="description" maxLength={2000} placeholder="Topics covered in this course" className="input" />
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700">{error.slice(0, 200)}</p>}
        <button className="btn">Create subject</button>
      </form>
    </div>
  )
}
