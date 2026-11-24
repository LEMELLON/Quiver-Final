'use client'
import { useState } from 'react'
import Link from 'next/link'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { parseScanExam, type QrPayload, type ScanExam } from '@/lib/qr'
import { track } from '@/lib/track'
import { ExamSheet } from './exam-sheet'

const MAX = 100

type Created = { exam: ScanExam; payload: QrPayload }

export function ExamBuilder({ reviewer, userId, quizzes, questions }: {
  reviewer: { id: string; title: string; subject_id: string }
  userId: string
  quizzes: { id: string; title: string }[]
  questions: { id: string; quizId: string; stem: string }[]
}) {
  const [sb] = useState(createOperationalBrowserClient)
  const [quizId, setQuizId] = useState(quizzes[0]?.id ?? '')
  const [excluded, setExcluded] = useState<Set<string>>(new Set()) // default: everything selected
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<Created | null>(null)

  const inQuiz = questions.filter((q) => q.quizId === quizId)
  const chosen = inQuiz.filter((q) => !excluded.has(q.id))
  const tooMany = chosen.length > MAX

  async function create() {
    setBusy(true)
    setError('')
    try {
      const made = await sb.rpc('create_printable_exam', { p_reviewer_id: reviewer.id, p_quiz_id: quizId, p_question_ids: chosen.map((q) => q.id) })
      if (made.error) throw new Error(made.error.message)
      const { id, qr_payload } = made.data as { id: string; qr_payload: QrPayload }
      const got = await sb.rpc('get_printable_exam', { p_exam_id: id })
      if (got.error) throw new Error(got.error.message)
      setCreated({ exam: parseScanExam(got.data), payload: qr_payload })
      track(sb, { userId, subjectId: reviewer.subject_id, event: 'exam.create', route: `/reviewer/${reviewer.id}/exam`, payload: { questions: chosen.length } })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the exam.')
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    return (
      <div className="space-y-4">
        <div className="no-print flex flex-wrap items-center gap-4">
          <button type="button" className="btn" onClick={() => window.print()}>Print / Save as PDF</button>
          <button type="button" className="btn" onClick={() => setCreated(null)}>Make another exam</button>
          <Link href={`/reviewer/${reviewer.id}`} className="text-blue-700 underline">Back to reviewer</Link>
        </div>
        <ExamSheet exam={created.exam} payload={created.payload} />
      </div>
    )
  }

  if (!quizzes.length) return <p className="text-gray-700">This subject has no quizzes yet. Create a quiz with questions first.</p>
  return (
    <div className="card space-y-4">
      <div className="no-print">
        <label htmlFor="exam-quiz" className="mb-1 block text-sm font-medium">Quiz</label>
        <select id="exam-quiz" className="input" value={quizId} onChange={(e) => { setQuizId(e.target.value); setExcluded(new Set()) }}>
          {quizzes.map((q) => <option key={q.id} value={q.id}>{q.title}</option>)}
        </select>
      </div>
      {inQuiz.length ? (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium tabular-nums">Questions ({chosen.length} of {inQuiz.length} selected, max {MAX})</legend>
          {inQuiz.map((q) => (
            <label key={q.id} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox" checked={!excluded.has(q.id)} className="mt-1"
                onChange={(e) => setExcluded((s) => { const n = new Set(s); if (e.target.checked) n.delete(q.id); else n.add(q.id); return n })}
              />
              <span className="line-clamp-2">{q.stem}</span>
            </label>
          ))}
        </fieldset>
      ) : <p className="text-gray-700">This quiz has no questions yet.</p>}
      {tooMany && <p role="alert" className="text-sm text-red-700">Select at most {MAX} questions.</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button type="button" className="btn" disabled={busy || !chosen.length || tooMany} onClick={() => void create()}>{busy ? 'Creating...' : 'Create printable exam'}</button>
    </div>
  )
}
