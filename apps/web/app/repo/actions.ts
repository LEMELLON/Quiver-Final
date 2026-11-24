'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { memberInput, quizInput, subjectInput, topicInput } from '@quiver/db'
import { db } from '@/lib/db'

const text = (form: FormData, key: string) => String(form.get(key) ?? '')
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
// Ids from FormData are untrusted; reject before they reach a path or query.
const uuid = (form: FormData, key: string) => (isUuid(text(form, key)) ? text(form, key) : finish('/repo', 'Invalid request'))
const subjectPath = (id: string) => `/repo/subjects/${encodeURIComponent(id)}`

// Success: refresh and clear any old ?error. Failure: back to the same page with the message inline.
function finish(path: string, error?: string): never {
  if (error) redirect(`${path}?error=${encodeURIComponent(error)}`)
  revalidatePath(path)
  redirect(path)
}

export async function createSubject(form: FormData) {
  const parsed = subjectInput.safeParse({ title: text(form, 'title'), description: text(form, 'description') })
  if (!parsed.success) finish('/repo', 'Title is required (max 120 characters).')
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  // Client-generated id and no .select(): RETURNING can fail RLS before the owner membership trigger is visible.
  const id = crypto.randomUUID()
  const { error } = await supabase.from('subjects').insert({ id, owner_id: user.id, ...parsed.data! })
  if (error) finish('/repo', error.message)
  redirect(subjectPath(id))
}

export async function updateSubject(form: FormData) {
  const id = uuid(form, 'subjectId')
  const parsed = subjectInput.safeParse({ title: text(form, 'title'), description: text(form, 'description') })
  if (!parsed.success) finish(subjectPath(id), 'Title is required (max 120 characters).')
  const { error } = await (await db()).from('subjects').update(parsed.data!).eq('id', id)
  finish(subjectPath(id), error?.message)
}

export async function deleteSubject(form: FormData) {
  const { error } = await (await db()).from('subjects').delete().eq('id', uuid(form, 'subjectId'))
  if (error) finish(subjectPath(uuid(form, 'subjectId')), error.message)
  finish('/repo')
}

export async function createTopic(form: FormData) {
  const path = subjectPath(uuid(form, 'subjectId'))
  const parsed = topicInput.safeParse({ subjectId: uuid(form, 'subjectId'), title: text(form, 'title') })
  if (!parsed.success) finish(path, 'Topic title is required.')
  const { error } = await (await db()).from('topics').insert({ subject_id: parsed.data!.subjectId, title: parsed.data!.title })
  finish(path, error?.message)
}

export async function renameTopic(form: FormData) {
  const path = subjectPath(uuid(form, 'subjectId'))
  const parsed = topicInput.safeParse({ subjectId: uuid(form, 'subjectId'), title: text(form, 'title') })
  if (!parsed.success) finish(path, 'Topic title is required.')
  const { error } = await (await db()).from('topics').update({ title: parsed.data!.title }).eq('id', uuid(form, 'topicId'))
  finish(path, error?.message)
}

export async function deleteTopic(form: FormData) {
  const { error } = await (await db()).from('topics').delete().eq('id', uuid(form, 'topicId'))
  finish(subjectPath(uuid(form, 'subjectId')), error?.message)
}

export async function createQuiz(form: FormData) {
  const path = subjectPath(uuid(form, 'subjectId'))
  const parsed = quizInput.safeParse({
    subjectId: uuid(form, 'subjectId'),
    topicId: text(form, 'topicId') ? uuid(form, 'topicId') : null,
    title: text(form, 'title'),
  })
  if (!parsed.success) finish(path, 'Quiz title is required.')
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const q = parsed.data!
  const { error } = await supabase
    .from('quizzes')
    .insert({ subject_id: q.subjectId, topic_id: q.topicId ?? null, owner_id: user.id, title: q.title })
  finish(path, error?.message)
}

export async function saveMember(form: FormData) {
  const path = subjectPath(uuid(form, 'subjectId'))
  const parsed = memberInput.safeParse({
    subjectId: uuid(form, 'subjectId'),
    email: text(form, 'email').trim(),
    role: text(form, 'role'),
  })
  if (!parsed.success) finish(path, 'Enter a valid email and role.')
  const m = parsed.data!
  const { error } = await (await db()).rpc('upsert_subject_member', {
    p_subject_id: m.subjectId,
    p_email: m.email,
    p_role: m.role,
  })
  finish(path, error?.message)
}

export async function removeMember(form: FormData) {
  const subjectId = uuid(form, 'subjectId')
  const { error } = await (await db())
    .from('subject_members')
    .delete()
    .eq('subject_id', subjectId)
    .eq('user_id', uuid(form, 'userId'))
  finish(subjectPath(subjectId), error?.message)
}
