import { quizExportSchema, type QuizExport } from '@quiver/db'

export type ExportVariantRow = {
  id: string
  variant_type: QuizExport['questions'][number]['variants'][number]['type']
  stem_style: string
  question_text: string
  choices: unknown
  is_default: boolean
  sort_order: number
}
export type ExportQuestionRow = {
  section_id: string | null
  sort_order: number
  tier: number
  source_page: number
  target_term: string
  source_snippet: string
  question_snippet: string
  answer_snippet: string
  question_variants: ExportVariantRow[]
}
export type KeyRow = {
  variant_id: string
  correct_answer_index: number | null
  correct_answer_indices: number[] | null
  expected_text_answers: string[] | null
}
export type ExportSource = {
  quiz: { title: string; description: string | null }
  sections: { id: string; title: string; description: string | null; sort_order: number }[]
  questions: ExportQuestionRow[]
  keys: KeyRow[]
}

/** Order matches quiz_question_order (unsectioned first) so re-import reproduces the taker order. */
export function buildExport(src: ExportSource): QuizExport {
  const sections = [...src.sections].sort((a, b) => a.sort_order - b.sort_order)
  const refOf = new Map(sections.map((s, i) => [s.id, `s${i}`]))
  const rank = (q: ExportQuestionRow) => (q.section_id ? sections.findIndex((s) => s.id === q.section_id) : -1)
  const keyOf = new Map(src.keys.map((k) => [k.variant_id, k]))

  const out = {
    formatVersion: 2 as const,
    title: src.quiz.title,
    ...(src.quiz.description ? { description: src.quiz.description } : {}),
    sections: sections.map((s) => ({ ref: refOf.get(s.id)!, title: s.title, ...(s.description ? { description: s.description } : {}) })),
    questions: [...src.questions]
      .sort((a, b) => rank(a) - rank(b) || a.sort_order - b.sort_order)
      .map((q) => ({
        ...(q.section_id ? { sectionRef: refOf.get(q.section_id) } : {}),
        tier: q.tier,
        sourcePage: q.source_page,
        targetTerm: q.target_term,
        sourceSnippet: q.source_snippet,
        questionSnippet: q.question_snippet,
        answerSnippet: q.answer_snippet,
        variants: [...q.question_variants]
          .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.sort_order - b.sort_order)
          .map((v) => {
            const k = keyOf.get(v.id)
            return {
              type: v.variant_type,
              stemStyle: v.stem_style as 'blank',
              text: v.question_text,
              choices: Array.isArray(v.choices) ? v.choices.map(String) : [],
              isDefault: v.is_default,
              answer: {
                ...(k?.correct_answer_index != null ? { index: k.correct_answer_index } : {}),
                ...(k?.correct_answer_indices?.length ? { indices: k.correct_answer_indices } : {}),
                ...(k?.expected_text_answers?.length ? { texts: k.expected_text_answers } : {}),
              },
            }
          }),
      })),
  }
  return quizExportSchema.parse(out)
}

export const exportFilename = (title: string) => `${title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 80) || 'quiz'}.quiz.json`

export const MAX_IMPORT_BYTES = 2_000_000

export type ParsedImport = { ok: true; data: QuizExport } | { ok: false; error: string }

/** Untrusted file text -> payload for import_quiz. */
export function parseImport(text: string): ParsedImport {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: 'File is too large (max 2 MB).' }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, error: 'Not valid JSON.' }
  }
  const parsed = quizExportSchema.safeParse(json)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    return { ok: false, error: `Invalid quiz file: ${i.path.join('.') || 'root'} ${i.message}` }
  }
  return { ok: true, data: parsed.data }
}
