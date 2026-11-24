import { notFound, redirect } from 'next/navigation'
import { can, type Role } from '@quiver/db'
import type { createOperationalServerClient } from '@quiver/db/operational'
import type { Key, VariantType } from './convert'
import { db } from './db'
import { UUID } from './qr'
import { answerText, type TrayQuestion } from './reviewer'

type Server = ReturnType<typeof createOperationalServerClient>

/** Reviewer + the caller's edit access; null reviewer = not found, `editor: false` = send to the subject page. */
export async function loadReviewer(sb: Server, reviewerId: string, userId: string) {
  const { data: reviewer } = await sb.from('reviewers').select('id, title, subject_id').eq('id', reviewerId).maybeSingle()
  if (!reviewer) return null
  const { data: member } = await sb.from('subject_members').select('role').eq('subject_id', reviewer.subject_id).eq('user_id', userId).maybeSingle()
  return { reviewer, editor: member ? can(member.role as Role, 'edit') : false }
}

/** Page preamble: uuid check, auth, load, editor gate. Returns the client, user and reviewer, or redirects / 404s. */
export async function requireEditor(reviewerId: string) {
  if (!UUID.test(reviewerId)) notFound()
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  const found = await loadReviewer(supabase, reviewerId, user.id)
  if (!found) notFound()
  if (!found.editor) redirect(`/repo/subjects/${found.reviewer.subject_id}`)
  return { supabase, user, reviewer: found.reviewer }
}

/** Every question of the subject's quizzes with its default variant; answers only when `withKeys` (editors). */
export async function loadTrayQuestions(sb: Server, subjectId: string, withKeys: boolean): Promise<TrayQuestion[]> {
  const { data: quizzes } = await sb.from('quizzes').select('id, title').eq('subject_id', subjectId).order('created_at')
  const perQuiz = await Promise.all((quizzes ?? []).map(async (quiz) => {
    const [qs, keys] = await Promise.all([
      sb.from('questions')
        .select('id, target_term, source_snippet, question_snippet, answer_snippet, question_variants(id, variant_type, question_text, choices, is_default, sort_order)')
        .eq('quiz_id', quiz.id).order('sort_order'),
      withKeys ? sb.rpc('get_quiz_answer_keys', { p_quiz_id: quiz.id }) : Promise.resolve({ data: [] }),
    ])
    const keyOf = new Map<string, Key>((keys.data ?? []).map((k) => [k.variant_id, {
      index: k.correct_answer_index ?? undefined, indices: k.correct_answer_indices ?? undefined, texts: k.expected_text_answers ?? undefined,
    }]))
    return (qs.data ?? []).flatMap((q): TrayQuestion[] => {
      const v = [...q.question_variants].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.sort_order - b.sort_order)[0]
      if (!v) return []
      const choices = Array.isArray(v.choices) ? v.choices.map(String) : []
      return [{
        id: q.id, quizId: quiz.id, quizTitle: quiz.title, term: q.target_term, type: v.variant_type as VariantType, stem: v.question_text, choices,
        answer: answerText(v.variant_type as VariantType, choices, keyOf.get(v.id) ?? {}),
        snippets: [q.source_snippet, q.question_snippet, q.answer_snippet],
      }]
    })
  }))
  return perQuiz.flat()
}

/** Signed URLs (1h) for figure paths in the private `sources` bucket. */
export async function signPaths(sb: Server, paths: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(paths)]
  if (!unique.length) return {}
  const { data } = await sb.storage.from('sources').createSignedUrls(unique, 3600)
  return Object.fromEntries((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : [])))
}
