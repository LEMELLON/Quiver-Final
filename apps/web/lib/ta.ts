import { ADVANCE_MIN_ANSWERS, accuracy, canAdvance, type TierStats } from './tiers'

export type MasteryRow = {
  question_id: string
  quiz_id: string
  tier: number
  times_seen: number
  times_correct: number
  next_review_at: string | null
  suggest_retire: boolean
  retired_by_user: boolean
}
export type QuizInfo = { id: string; subject_id: string; title: string }
export type NewScheduleItem = { subject_id: string; quiz_id: string; target_tier: number; scheduled_for: string; reason: string }
export type PendingItem = { quiz_id: string | null; reason: string }

export const WEAK_ACCURACY = 0.6
export const WEAK_MIN_QUESTIONS = 3
const DAY_MS = 86_400_000
const pct = (n: number) => `${Math.round(n * 100)}%`

export function recommendTier(rows: MasteryRow[]): { tier: 1 | 2 | 3; reason: string } {
  let note = ''
  for (const tier of [1, 2, 3] as const) {
    const at = rows.filter((r) => r.tier === tier)
    const stats: TierStats = {
      answered: at.reduce((n, r) => n + r.times_seen, 0),
      correct: at.reduce((n, r) => n + r.times_correct, 0),
    }
    if (!canAdvance(stats)) {
      const why = stats.answered < ADVANCE_MIN_ANSWERS
        ? `${stats.answered} of ${ADVANCE_MIN_ANSWERS} answers so far`
        : `accuracy ${pct(accuracy(stats))} is below 80%`
      return { tier, reason: `${note}Practice Tier ${tier}: ${why}.` }
    }
    note = `Tier ${tier} passed (${pct(accuracy(stats))}). `
  }
  return { tier: 3, reason: `${note}All tiers passed; review or retire mastered questions.` }
}

export const retireCandidates = (rows: MasteryRow[]) => rows.filter((r) => r.suggest_retire && !r.retired_by_user)

export function buildSchedule(rows: MasteryRow[], quizzes: QuizInfo[], pending: PendingItem[], now: Date): NewScheduleItem[] {
  const tomorrow = new Date(now.getTime() + DAY_MS).toISOString()
  const has = (quizId: string, prefix: string) => pending.some((p) => p.quiz_id === quizId && p.reason.startsWith(prefix))
  const out: NewScheduleItem[] = []

  for (const quiz of quizzes) {
    const live = rows.filter((r) => r.quiz_id === quiz.id && !r.retired_by_user)
    const target_tier = recommendTier(live).tier
    const reviews = live.flatMap((r) => (r.next_review_at ? [r.next_review_at] : [])).sort()

    if (!has(quiz.id, 'Retake')) {
      out.push({
        subject_id: quiz.subject_id, quiz_id: quiz.id, target_tier,
        scheduled_for: reviews[0] ?? tomorrow,
        reason: reviews.length ? `Retake "${quiz.title}": next review due` : `Retake "${quiz.title}": not attempted yet`,
      })
    }

    const weak = live.filter((r) => r.times_seen > 0 && r.times_correct / r.times_seen < WEAK_ACCURACY)
    if (weak.length >= WEAK_MIN_QUESTIONS && !has(quiz.id, 'Weak subset')) {
      out.push({
        subject_id: quiz.subject_id, quiz_id: quiz.id, target_tier,
        scheduled_for: tomorrow,
        reason: `Weak subset in "${quiz.title}": ${weak.length} questions under ${pct(WEAK_ACCURACY)}`,
      })
    }
  }
  return out
}
