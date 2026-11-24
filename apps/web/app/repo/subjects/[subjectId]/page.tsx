import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { can, type Role } from '@quiver/db'
import { db } from '@/lib/db'
import { GenerateForm } from '@/components/generate-form'
import { ImportQuiz } from '@/components/import-quiz'
import { TaPanel } from '@/components/ta-panel'
import { UploadSource } from '@/components/upload-source'
import { loadTa } from '@/lib/ta-data'
import {
  createQuiz, createReviewer, createTopic, deleteSubject, deleteTopic, removeMember, renameTopic, saveMember, updateSubject,
} from '../../actions'

const ROLES: Role[] = ['owner', 'editor', 'viewer']

function RoleSelect({ id, value }: { id: string; value?: Role }) {
  return (
    <select id={id} name="role" defaultValue={value ?? 'viewer'} className="input w-auto">
      {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
    </select>
  )
}

export default async function SubjectPage({
  params, searchParams,
}: {
  params: Promise<{ subjectId: string }>
  searchParams: Promise<{ error?: string }>
}) {
  const { subjectId } = await params
  const { error } = await searchParams
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [subject, me, topics, quizzes, sources, members, ta, reviewers] = await Promise.all([
    supabase.from('subjects').select('id, title, description').eq('id', subjectId).maybeSingle(),
    supabase.from('subject_members').select('role').eq('subject_id', subjectId).eq('user_id', user.id).maybeSingle(),
    supabase.from('topics').select('id, title').eq('subject_id', subjectId).order('sort_order'),
    supabase.from('quizzes').select('id, title, topic_id').eq('subject_id', subjectId).order('created_at'),
    supabase.from('sources').select('id, filename, mime_type, page_count').eq('subject_id', subjectId).order('created_at'),
    supabase.rpc('list_subject_members', { p_subject_id: subjectId }),
    loadTa(supabase, subjectId),
    supabase.from('reviewers').select('id, title').eq('subject_id', subjectId).order('created_at'),
  ])
  if (!subject.data || !me.data) notFound()

  const role = me.data.role as Role
  const canEdit = can(role, 'edit')
  const topicTitle = new Map(topics.data?.map((t) => [t.id, t.title]))

  return (
    <div className="space-y-8">
      {error && <p role="alert" className="rounded-md border border-red-700 bg-red-50 p-3 text-sm text-red-700">{error.slice(0, 200)}</p>}

      <section className="card space-y-4">
        <p className="text-sm text-gray-700"><Link href="/repo" className="underline">All subjects</Link> / Your role: {role}</p>
        {canEdit ? (
          <form action={updateSubject} className="space-y-4">
            <input type="hidden" name="subjectId" value={subjectId} />
            <div>
              <label htmlFor="title" className="mb-1 block text-sm font-medium">Title</label>
              <input id="title" name="title" required maxLength={120} defaultValue={subject.data.title} className="input" />
            </div>
            <div>
              <label htmlFor="description" className="mb-1 block text-sm font-medium">Description</label>
              <textarea id="description" name="description" maxLength={2000} rows={3} defaultValue={subject.data.description ?? ''} className="input" />
            </div>
            <button className="btn">Save subject</button>
          </form>
        ) : (
          <>
            <h1 className="text-3xl font-bold text-balance">{subject.data.title}</h1>
            <p className="text-pretty text-gray-700">{subject.data.description}</p>
          </>
        )}
        {can(role, 'delete') && (
          <form action={deleteSubject}>
            <input type="hidden" name="subjectId" value={subjectId} />
            <button className="btn bg-red-700 hover:bg-red-800" aria-label={`Delete subject ${subject.data.title}`}>Delete subject</button>
          </form>
        )}
      </section>

      <section className="card space-y-4">
        <h2 className="text-2xl font-semibold">Topics</h2>
        {topics.data?.length ? (
          <ul className="space-y-2">
            {topics.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                {canEdit ? (
                  <>
                    <form action={renameTopic} className="flex gap-2">
                      <input type="hidden" name="subjectId" value={subjectId} />
                      <input type="hidden" name="topicId" value={t.id} />
                      <input name="title" defaultValue={t.title} required maxLength={120} aria-label={`Rename topic ${t.title}`} className="input" />
                      <button className="btn">Rename</button>
                    </form>
                    <form action={deleteTopic}>
                      <input type="hidden" name="subjectId" value={subjectId} />
                      <input type="hidden" name="topicId" value={t.id} />
                      <button className="btn bg-red-700 hover:bg-red-800" aria-label={`Delete topic ${t.title}`}>Delete</button>
                    </form>
                  </>
                ) : t.title}
              </li>
            ))}
          </ul>
        ) : <p className="text-gray-700">No topics yet.</p>}
        {canEdit && (
          <form action={createTopic} className="flex gap-2">
            <input type="hidden" name="subjectId" value={subjectId} />
            <input name="title" required maxLength={120} aria-label="New topic title" placeholder="New topic" className="input" />
            <button className="btn">Add topic</button>
          </form>
        )}
      </section>

      <section className="card space-y-4">
        <h2 className="text-2xl font-semibold">Quizzes</h2>
        {quizzes.data?.length ? (
          <ul className="space-y-2">
            {quizzes.data.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-x-4">
                <span className="font-medium">{q.title}</span>
                {q.topic_id && <span className="text-sm text-gray-700">{topicTitle.get(q.topic_id)}</span>}
                {canEdit && <Link href={`/maker/${q.id}`} className="text-blue-700 underline">Edit</Link>}
                <Link href={`/taker/${q.id}`} className="text-blue-700 underline">Take</Link>
                {canEdit && <GenerateForm quizId={q.id} sources={sources.data ?? []} />}
              </li>
            ))}
          </ul>
        ) : <p className="text-gray-700">No quizzes yet.</p>}
        {canEdit && (
          <form action={createQuiz} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="subjectId" value={subjectId} />
            <div>
              <label htmlFor="quiz-title" className="mb-1 block text-sm font-medium">Quiz title</label>
              <input id="quiz-title" name="title" required maxLength={200} className="input" />
            </div>
            <div>
              <label htmlFor="quiz-topic" className="mb-1 block text-sm font-medium">Topic (optional)</label>
              <select id="quiz-topic" name="topicId" className="input">
                <option value="">None</option>
                {topics.data?.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
              </select>
            </div>
            <button className="btn">Create quiz</button>
          </form>
        )}
        {canEdit && <ImportQuiz subjectId={subjectId} userId={user.id} />}
      </section>

      {canEdit && (
        <section className="card space-y-4">
          <h2 className="text-2xl font-semibold">Reviewers</h2>
          {reviewers.data?.length ? (
            <ul className="space-y-2">
              {reviewers.data.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4">
                  <span className="font-medium">{r.title}</span>
                  <Link href={`/reviewer/${r.id}`} className="text-blue-700 underline">Open</Link>
                  <Link href={`/reviewer/${r.id}/print`} className="text-blue-700 underline">Print</Link>
                  <Link href={`/reviewer/${r.id}/flashcards`} className="text-blue-700 underline">Flashcards</Link>
                  <Link href={`/reviewer/${r.id}/exam`} className="text-blue-700 underline">QR exam</Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-gray-700">No reviewers yet. Create one to lay out a cheat sheet, flashcards or a QR exam.</p>}
          <form action={createReviewer} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="subjectId" value={subjectId} />
            <div>
              <label htmlFor="reviewer-title" className="mb-1 block text-sm font-medium">Reviewer title</label>
              <input id="reviewer-title" name="title" required maxLength={120} className="input" />
            </div>
            <button className="btn">New reviewer</button>
          </form>
        </section>
      )}

      <TaPanel subjectId={subjectId} rows={ta.rows} questions={ta.questions} quizzes={ta.quizzes} pending={ta.pending} />

      <section className="card space-y-4">
        <h2 className="text-2xl font-semibold">Sources</h2>
        {sources.data?.length ? (
          <ul className="space-y-1">
            {sources.data.map((s) => (
              <li key={s.id} className="text-sm">
                <span className="font-medium">{s.filename}</span>{' '}
                <span className="text-gray-700">{s.mime_type}, <span className="tabular-nums">{s.page_count}</span> pages</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-gray-700">No sources yet.</p>}
        {canEdit && <UploadSource subjectId={subjectId} topics={topics.data ?? []} />}
      </section>

      <section className="card space-y-4">
        <h2 className="text-2xl font-semibold">Members</h2>
        <ul className="space-y-2">
          {members.data?.map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{m.display_name ?? m.email}</span>
              <span className="text-sm text-gray-700">{m.email}</span>
              {can(role, 'manage_members') && m.user_id !== user.id ? (
                <>
                  <form action={saveMember} className="flex gap-2">
                    <input type="hidden" name="subjectId" value={subjectId} />
                    <input type="hidden" name="email" value={m.email} />
                    <label htmlFor={`role-${m.user_id}`} className="sr-only">Role for {m.email}</label>
                    <RoleSelect id={`role-${m.user_id}`} value={m.role as Role} />
                    <button className="btn">Change role</button>
                  </form>
                  <form action={removeMember}>
                    <input type="hidden" name="subjectId" value={subjectId} />
                    <input type="hidden" name="userId" value={m.user_id} />
                    <button className="btn bg-red-700 hover:bg-red-800" aria-label={`Remove ${m.email}`}>Remove</button>
                  </form>
                </>
              ) : <span className="text-sm">{m.role}</span>}
            </li>
          ))}
        </ul>
        {can(role, 'manage_members') && (
          <form action={saveMember} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="subjectId" value={subjectId} />
            <div>
              <label htmlFor="invite-email" className="mb-1 block text-sm font-medium">Invite by email</label>
              <input id="invite-email" name="email" type="email" required className="input" />
            </div>
            <div>
              <label htmlFor="invite-role" className="mb-1 block text-sm font-medium">Role</label>
              <RoleSelect id="invite-role" />
            </div>
            <button className="btn">Invite</button>
          </form>
        )}
      </section>
    </div>
  )
}
