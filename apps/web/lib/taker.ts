import type { VariantType } from './convert'

/** The slice of the Supabase client the taker needs; lets tests pass a fake. */
export type Rpc = {
  rpc(fn: string, args?: object): PromiseLike<{ data: unknown; error: { message: string } | null }>
}

export type TakerVariant = { id: string; variant_type: VariantType; question_text: string; choices: string[] }
export type TakerQuestion = {
  id: string
  section_id: string | null
  position: number
  tier: number
  source_page: number
  variant: TakerVariant
}
export type TakerSection = { id: string; title: string; description: string | null; sort_order: number }
export type TakerQuiz = {
  quiz: { id: string; title: string; description: string | null; subject_id: string }
  sections: TakerSection[]
  questions: TakerQuestion[]
}
export type Mode = 'normal' | 'tiered' | 'kahoot_solo' | 'flashcard'
export type Answer = { index?: number; indices?: number[]; text?: string }
export type Graded = {
  is_correct: boolean
  question_snippet: string
  answer_snippet: string
  source_page: number
  next_review_at: string
  suggest_retire: boolean
}

/** A repeat (session, question) grade; the first result already counted, so callers treat it as success. */
export class AlreadyAnswered extends Error {}
export const isAlreadyAnswered = (message: string) => /already answered/i.test(message)

const FRIENDLY: [RegExp, string][] = [
  [/quiz is live/i, 'This quiz is in a live game right now'],
  [/no live-eligible questions/i, 'This quiz needs multiple-choice, true/false or situational questions with 2 to 4 choices to go live.'],
  [/session full/i, 'This game is full.'],
  [/session already started/i, 'This game has already started'],
]
/** Single place that maps RPC error strings (migration 0012) to learner-facing text. */
export const friendlyError = (message: string) => FRIENDLY.find(([re]) => re.test(message))?.[1] ?? message

async function call<T>(sb: Rpc, fn: string, args: object): Promise<T> {
  const { data, error } = await sb.rpc(fn, args)
  if (!error) return data as T
  throw isAlreadyAnswered(error.message) ? new AlreadyAnswered(error.message) : new Error(friendlyError(error.message))
}

/** Boundary check for the get_taker_quiz jsonb; choices come back as jsonb so normalise to strings. */
export function parseTakerQuiz(raw: unknown): TakerQuiz {
  const q = raw as TakerQuiz | null
  if (!q || !Array.isArray(q.questions) || !Array.isArray(q.sections) || !q.quiz?.id) throw new Error('Malformed quiz payload')
  return {
    ...q,
    questions: q.questions.map((x) => ({ ...x, variant: { ...x.variant, choices: (x.variant.choices ?? []).map(String) } })),
  }
}

export const fetchTakerQuiz = async (sb: Rpc, quizId: string) =>
  parseTakerQuiz(await call(sb, 'get_taker_quiz', { p_quiz_id: quizId }))

export const startSession = (sb: Rpc, quizId: string, mode: Mode | 'qr_exam', examLevel: number | null = null) =>
  call<string>(sb, 'start_quiz_session', { p_quiz_id: quizId, p_mode: mode, p_exam_level: examLevel })

export type GradeContext = { sessionId: string; mode: Mode; examLevel?: number }
export type GradeInput =
  | { kind: 'answer'; answer: Answer; timeMs?: number }
  | { kind: 'skip'; timeMs?: number }
  | { kind: 'self'; correct: boolean; timeMs?: number }

/** One grade_attempt call. The server owns correctness; the client only sends what the learner chose. */
export function grade(sb: Rpc, ctx: GradeContext, q: TakerQuestion, input: GradeInput): Promise<Graded> {
  const args: Record<string, unknown> = {
    p_session_id: ctx.sessionId,
    p_question_id: q.id,
    p_variant_id: q.variant.id,
    p_mode: ctx.mode,
    p_exam_level: ctx.examLevel ?? null,
    p_time_ms: input.timeMs ?? null,
  }
  switch (input.kind) {
    case 'skip': args.p_is_skipped = true; break
    case 'self': args.p_self_correct = input.correct; break
    case 'answer':
      args.p_selected_index = input.answer.index ?? null
      args.p_selected_indices = input.answer.indices ?? null
      args.p_text_answer = input.answer.text ?? null
      break
    default: throw new Error(`unknown input ${input satisfies never}`)
  }
  return call<Graded>(sb, 'grade_attempt', args)
}

export const finishSession = (sb: Rpc, sessionId: string) =>
  call<{ score: number; accuracy: number | null; attempts: number }>(sb, 'finish_session', { p_session_id: sessionId })

export const revealAnswer = (sb: Rpc, sessionId: string, questionId: string) =>
  call<{ answer_text: string | null; answer_snippet: string; source_page: number }>(sb, 'reveal_answer', {
    p_session_id: sessionId,
    p_question_id: questionId,
  })

export const isAnswered = (v: VariantType, a: Answer | undefined) => {
  if (!a) return false
  if (v === 'checkbox') return (a.indices?.length ?? 0) > 0
  if (v === 'sentence') return (a.text ?? '').trim().length > 0
  return a.index !== undefined
}

/** Section-by-section order; unsectioned questions first (matches quiz_question_order). */
export function groupBySection(quiz: TakerQuiz): { id: string | null; title: string; questions: TakerQuestion[] }[] {
  const groups = [
    { id: null as string | null, title: 'General', questions: quiz.questions.filter((q) => !q.section_id) },
    ...[...quiz.sections]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => ({ id: s.id as string | null, title: s.title, questions: quiz.questions.filter((q) => q.section_id === s.id) })),
  ]
  return groups.filter((g) => g.questions.length > 0)
}
