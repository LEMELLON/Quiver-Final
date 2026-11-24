import type { VariantType } from './convert'
import { AlreadyAnswered, finishSession, friendlyError, grade, startSession, type Answer, type Graded, type Rpc, type TakerQuestion, type TakerVariant } from './taker'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export type QrPayload = { e: string; h: string }

/** Boundary check for scanned text: `{e: uuid, h: 16 hex}` or null. */
export function parseQrPayload(text: string): QrPayload | null {
  try {
    const o = JSON.parse(text) as Partial<QrPayload> | null
    if (typeof o?.e === 'string' && UUID.test(o.e) && typeof o.h === 'string' && /^[0-9a-f]{16}$/.test(o.h)) return { e: o.e.toLowerCase(), h: o.h }
  } catch {
    // not JSON: not ours
  }
  return null
}

export type ScanExam = {
  exam_id: string
  quiz_id: string
  version_hash: string
  title: string
  stale: boolean
  items: { position: number; question_id: string; variant: TakerVariant }[]
}

/** Boundary check for get_printable_exam jsonb (`stale` is optional until migration 0014). */
export function parseScanExam(raw: unknown): ScanExam {
  const x = raw as Partial<ScanExam> | null
  if (!x || !x.exam_id || !x.quiz_id || typeof x.version_hash !== 'string' || !Array.isArray(x.items)) throw new Error('Malformed exam payload')
  return {
    exam_id: x.exam_id, quiz_id: x.quiz_id, version_hash: x.version_hash, title: String(x.title ?? 'Exam'), stale: x.stale === true,
    items: x.items.map((i) => ({ ...i, variant: { ...i.variant, choices: (i.variant.choices ?? []).map(String) } })),
  }
}

/** A warning (stop) message when the scanned copy no longer matches the exam, else null. */
export function staleWarning(p: QrPayload, exam: ScanExam): string | null {
  if (exam.stale) return 'This exam changed after printing; ask your teacher.'
  if (p.h !== exam.version_hash.slice(0, 16)) return 'This printed copy does not match the current exam; ask your teacher.'
  return null
}

export async function fetchExam(sb: Rpc, p: QrPayload): Promise<ScanExam> {
  const { data, error } = await sb.rpc('get_printable_exam', { p_exam_id: p.e })
  if (error) throw new Error(friendlyError(error.message))
  return parseScanExam(data)
}

/** Bubble entry: chosen choice indices, or the write-in text for sentence items. */
export type Entry = number[] | string
export const letter = (i: number) => String.fromCharCode(65 + i)

/** Clicking a bubble: checkbox toggles, every other type selects exactly one. */
export function toggleBubble(type: VariantType, entry: Entry | undefined, i: number): number[] {
  const cur = Array.isArray(entry) ? entry : []
  if (type !== 'checkbox') return [i]
  return cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort((a, b) => a - b)
}

/** Entry -> grade_attempt answer; null when blank (the item is skipped, not graded). */
export function toAnswer(type: VariantType, entry: Entry | undefined): Answer | null {
  if (type === 'sentence') {
    const text = typeof entry === 'string' ? entry.trim() : ''
    return text ? { text } : null
  }
  if (!Array.isArray(entry) || !entry.length) return null
  return type === 'checkbox' ? { indices: entry } : { index: entry[0] }
}

export type ExamResult = { score: number; accuracy: number | null; items: { position: number; graded: Graded | null }[] }

/** Server-graded: start session -> grade_attempt per answered item -> finish_session (feeds FF2 mastery). */
export async function submitExam(sb: Rpc, exam: ScanExam, entries: Record<number, Entry>): Promise<ExamResult> {
  const sessionId = await startSession(sb, exam.quiz_id, 'qr_exam')
  // The server derives the real mode from the session; 'normal' is only the required argument.
  const ctx = { sessionId, mode: 'normal' as const }
  const items: ExamResult['items'] = []
  try {
    // Sequential: grade_attempt calls share one session row; blanks are recorded as skips (as in Normal mode).
    for (const it of exam.items) {
      const answer = toAnswer(it.variant.variant_type, entries[it.position])
      const q: TakerQuestion = { id: it.question_id, section_id: null, position: it.position, tier: 1, source_page: 0, variant: it.variant }
      try {
        const graded = await grade(sb, ctx, q, answer ? { kind: 'answer', answer } : { kind: 'skip' })
        items.push({ position: it.position, graded: answer ? graded : null })
      } catch (e) {
        if (!(e instanceof AlreadyAnswered)) throw e
        items.push({ position: it.position, graded: null })
      }
    }
  } catch (e) {
    await finishSession(sb, sessionId).catch(() => {}) // close the session on a mid-way failure; keep the original error
    throw e
  }
  const { score, accuracy } = await finishSession(sb, sessionId)
  return { score, accuracy, items }
}
