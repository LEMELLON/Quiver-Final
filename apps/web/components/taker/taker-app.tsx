'use client'
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { buildExport, exportFilename, type ExportQuestionRow } from '@/lib/quiz-json'
import { LEVEL_LABEL, type Level } from '@/lib/tiers'
import { friendlyError, startSession, type Mode, type TakerQuiz } from '@/lib/taker'
import { track } from '@/lib/track'
import { Flashcards } from './flashcards'
import { KahootSolo, kahootQuestions } from './kahoot-solo'
import { NormalQuiz } from './normal-quiz'
import { ErrorLine } from './shared'
import { TieredQuiz } from './tiered-quiz'

type View = { kind: 'hub' } | { kind: 'run'; mode: Mode; sessionId: string; level: Level }

export function TakerApp({ quiz, userId, canEdit }: { quiz: TakerQuiz; userId: string; canEdit: boolean }) {
  const router = useRouter()
  const [sb] = useState(() => createOperationalBrowserClient())
  const [view, setView] = useState<View>({ kind: 'hub' })
  const [level, setLevel] = useState<Level>(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const subjectId = quiz.quiz.subject_id
  const route = `/taker/${quiz.quiz.id}`
  const hasQuestions = quiz.questions.length > 0

  async function start(mode: Mode) {
    setBusy(true)
    setError('')
    try {
      const sessionId = await startSession(sb, quiz.quiz.id, mode, mode === 'tiered' ? level : null)
      track(sb, { userId, subjectId, event: `taker.${mode}`, route })
      if (mode === 'flashcard') track(sb, { userId, subjectId, event: 'flashcard.session', route })
      setView({ kind: 'run', mode, sessionId, level })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the session.')
    }
    setBusy(false)
  }

  async function hostLive() {
    setBusy(true)
    setError('')
    const { data, error: err } = await sb.rpc('create_live_session', { p_quiz_id: quiz.quiz.id })
    if (err) {
      setError(friendlyError(err.message))
      return setBusy(false)
    }
    track(sb, { userId, subjectId, event: 'live.host_create', route })
    router.push(`/live/host/${(data as { id: string }).id}`)
  }

  async function exportJson() {
    setBusy(true)
    setError('')
    try {
      const [sections, questions, keys] = await Promise.all([
        sb.from('quiz_sections').select('id, title, description, sort_order').eq('quiz_id', quiz.quiz.id),
        sb.from('questions').select('*, question_variants(*)').eq('quiz_id', quiz.quiz.id).returns<ExportQuestionRow[]>(),
        sb.rpc('get_quiz_answer_keys', { p_quiz_id: quiz.quiz.id }),
      ])
      const failed = sections.error ?? questions.error ?? keys.error
      if (failed) throw new Error(failed.message)
      const out = buildExport({
        quiz: { title: quiz.quiz.title, description: quiz.quiz.description },
        sections: sections.data ?? [],
        questions: questions.data ?? [],
        keys: keys.data ?? [],
      })
      const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = exportFilename(quiz.quiz.title)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      track(sb, { userId, subjectId, event: 'quiz.export', route })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.')
    }
    setBusy(false)
  }

  const exit = () => setView({ kind: 'hub' })

  if (view.kind === 'run') {
    const props = { sb, quiz, sessionId: view.sessionId, onExit: exit }
    return (
      <div className="space-y-4">
        <button type="button" className="text-blue-700 underline" onClick={exit}>Leave and return to modes</button>
        {view.mode === 'normal' && <NormalQuiz {...props} />}
        {view.mode === 'tiered' && <TieredQuiz {...props} level={view.level} />}
        {view.mode === 'kahoot_solo' && <KahootSolo {...props} />}
        {view.mode === 'flashcard' && <Flashcards {...props} />}
      </div>
    )
  }

  const card = 'card flex flex-col gap-3'
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <p className="text-sm text-gray-700"><Link href={`/repo/subjects/${subjectId}`} className="underline">Back to subject</Link></p>
        <h1 className="text-3xl font-bold text-balance">{quiz.quiz.title}</h1>
        {quiz.quiz.description && <p className="text-pretty text-gray-700">{quiz.quiz.description}</p>}
        <p className="text-sm text-gray-700"><span className="tabular-nums">{quiz.questions.length}</span> questions</p>
      </header>
      {error && <ErrorLine msg={error} />}
      {!hasQuestions && (
        <div className="card space-y-2">
          <p>This quiz has no questions yet.</p>
          {canEdit && <Link href={`/maker/${quiz.quiz.id}`} className="btn">Add questions in the maker</Link>}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <section className={card}>
          <h2 className="text-xl font-semibold">Normal quiz</h2>
          <p className="text-sm text-gray-700">Go section by section, review, then submit for grading and source-backed explanations.</p>
          <button type="button" className="btn" disabled={busy || !hasQuestions} onClick={() => start('normal')}>Start</button>
        </section>
        <section className={card}>
          <h2 className="text-xl font-semibold">Tiered mastery</h2>
          <p className="text-sm text-gray-700">Climb Tier 1 to 3; reach 80% over 5 answers to advance.</p>
          <label htmlFor="level" className="text-sm font-medium">Exam level</label>
          <select id="level" className="input" value={level} onChange={(e) => setLevel(Number(e.target.value) as Level)}>
            {([1, 2, 3, 4] as const).map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
          </select>
          <button type="button" className="btn" disabled={busy || !hasQuestions} onClick={() => start('tiered')}>Start level {level}</button>
        </section>
        <section className={card}>
          <h2 className="text-xl font-semibold">Kahoot solo</h2>
          <p className="text-sm text-gray-700">20 seconds per question. Faster answers and streaks score more.</p>
          <button type="button" className="btn" disabled={busy || kahootQuestions(quiz).length === 0} onClick={() => start('kahoot_solo')}>Start</button>
        </section>
        <section className={card}>
          <h2 className="text-xl font-semibold">Flashcards</h2>
          <p className="text-sm text-gray-700">Flip each card, then rate yourself. Feeds your spaced repetition schedule.</p>
          <button type="button" className="btn" disabled={busy || !hasQuestions} onClick={() => start('flashcard')}>Start</button>
        </section>
        {canEdit && (
          <>
            <section className={card}>
              <h2 className="text-xl font-semibold">Host live</h2>
              <p className="text-sm text-gray-700">Run a Kahoot game for a room. Players join with a PIN.</p>
              <p className="text-sm text-gray-700"><span className="tabular-nums">{kahootQuestions(quiz).length}</span> of <span className="tabular-nums">{quiz.questions.length}</span> questions are live-eligible (multiple choice, true/false or situational, 2 to 4 choices).</p>
              <button type="button" className="btn" disabled={busy || !hasQuestions} onClick={hostLive}>Host live game</button>
            </section>
            <section className={card}>
              <h2 className="text-xl font-semibold">Export</h2>
              <p className="text-sm text-gray-700">Download this quiz as portable formatVersion 2 JSON, answer keys included.</p>
              <button type="button" className="btn" disabled={busy} onClick={exportJson}>Export JSON</button>
              <Link href={`/maker/${quiz.quiz.id}`} className="text-blue-700 underline">Edit in the maker</Link>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
