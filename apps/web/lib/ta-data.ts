import type { createOperationalServerClient } from '@quiver/db/operational'
import { parseTakerQuiz } from './taker'
import type { MasteryRow, PendingItem, QuizInfo } from './ta'

type Db = ReturnType<typeof createOperationalServerClient>

export type QuestionInfo = { quiz_id: string; text: string }
export type ScheduleRow = PendingItem & { id: string; scheduled_for: string; target_tier: number | null }

/** The signed-in user's mastery across a subject, joined to tiers via get_taker_quiz (questions are not directly readable). */
export async function loadTa(sb: Db, subjectId: string) {
  const { data: quizRows } = await sb.from('quizzes').select('id, subject_id, title').eq('subject_id', subjectId).order('created_at')
  const quizzes: QuizInfo[] = quizRows ?? []

  // A failing/malformed quiz is skipped so one bad quiz cannot crash the subject page.
  const taker = await Promise.all(quizzes.map(async (q) => {
    try {
      return parseTakerQuiz((await sb.rpc('get_taker_quiz', { p_quiz_id: q.id })).data)
    } catch {
      return null
    }
  }))
  const questions = new Map<string, QuestionInfo & { tier: number }>()
  for (const t of taker) {
    if (!t) continue
    for (const q of t.questions) questions.set(q.id, { quiz_id: t.quiz.id, tier: q.tier, text: q.variant.question_text })
  }

  // No `.in(ids)` (URL length); RLS scopes mastery to the caller, so filter in memory.
  const { data: mastery } = await sb.from('user_question_mastery')
    .select('question_id, times_seen, times_correct, next_review_at, suggest_retire, retired_by_user')
  const rows: MasteryRow[] = (mastery ?? []).flatMap((m) => {
    const info = questions.get(m.question_id)
    return info ? [{ ...m, quiz_id: info.quiz_id, tier: info.tier }] : []
  })

  const { data: pending } = await sb.from('study_schedule_items')
    .select('id, quiz_id, reason, scheduled_for, target_tier').eq('subject_id', subjectId).eq('status', 'pending').order('scheduled_for')

  return { quizzes, rows, questions, pending: (pending ?? []) as ScheduleRow[] }
}
