'use client'
import { useEffect, useRef, useState } from 'react'
import { isKahootEligible, KAHOOT_LIMIT_MS, points } from '@/lib/kahoot'
import { finishSession, grade, type Graded, type Rpc, type TakerQuestion, type TakerQuiz } from '@/lib/taker'
import { Countdown, ErrorLine, Explanation, ShapeTile, useRemainingMs } from './shared'

export const kahootQuestions = (quiz: TakerQuiz) => quiz.questions.filter(isKahootEligible)

type Outcome = { g: Graded; gained: number; streak: number; timedOut: boolean }

export function KahootSolo({ sb, quiz, sessionId, onExit }: { sb: Rpc; quiz: TakerQuiz; sessionId: string; onExit: () => void }) {
  const questions = kahootQuestions(quiz)
  const [i, setI] = useState(0)
  const [score, setScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false) // state is stale between rapid clicks
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  async function answer(q: TakerQuestion, choice: number | null, elapsedMs: number) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const g = await grade(sb, { sessionId, mode: 'kahoot_solo' }, q,
        choice === null ? { kind: 'skip', timeMs: elapsedMs } : { kind: 'answer', answer: { index: choice }, timeMs: elapsedMs })
      const nextStreak = g.is_correct ? streak + 1 : 0
      const gained = points(g.is_correct, elapsedMs, KAHOOT_LIMIT_MS, nextStreak)
      setScore((s) => s + gained)
      setStreak(nextStreak)
      setOutcome({ g, gained, streak: nextStreak, timedOut: choice === null })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Grading failed')
    }
    inFlight.current = false
    setBusy(false)
  }

  async function next() {
    setOutcome(null)
    if (i + 1 < questions.length) return setI(i + 1)
    try {
      await finishSession(sb, sessionId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not finish the session.')
    }
    setDone(true)
  }

  if (questions.length === 0) {
    return (
      <div className="space-y-4">
        <p className="text-gray-700">Kahoot needs multiple-choice, true/false or situational questions with 2 to 4 choices.</p>
        <button type="button" className="btn" onClick={onExit}>Back to modes</button>
      </div>
    )
  }

  if (done) {
    return (
      <section className="space-y-4" aria-labelledby="solo-done">
        <h2 id="solo-done" className="text-2xl font-semibold">Finished</h2>
        <p className="text-lg">Final score <span className="font-bold tabular-nums">{score}</span></p>
        {error && <ErrorLine msg={error} />}
        <button type="button" className="btn" onClick={onExit}>Back to modes</button>
      </section>
    )
  }

  const q = questions[i]
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-sm">
        <span>Question <span className="tabular-nums">{i + 1}</span> of <span className="tabular-nums">{questions.length}</span></span>
        <span>Score <span className="font-bold tabular-nums">{score}</span> / Streak <span className="tabular-nums">{streak}</span></span>
      </div>
      {error && <ErrorLine msg={error} />}
      {outcome ? (
        <div className="card space-y-3">
          <p className="font-medium text-pretty">{q.variant.question_text}</p>
          <p className="text-lg font-semibold">
            {outcome.timedOut ? 'Time is up' : outcome.g.is_correct ? `Correct, +${outcome.gained} points` : 'Incorrect'}
            {outcome.g.is_correct && outcome.streak > 1 && <span className="ml-2 text-base font-normal">Streak {outcome.streak}</span>}
          </p>
          <Explanation g={outcome.g} />
          <button type="button" className="btn" onClick={next}>{i + 1 < questions.length ? 'Next question' : 'Finish'}</button>
        </div>
      ) : (
        <SoloQuestion key={q.id} q={q} busy={busy} onAnswer={answer} />
      )}
    </div>
  )
}

function SoloQuestion({ q, busy, onAnswer }: { q: TakerQuestion; busy: boolean; onAnswer: (q: TakerQuestion, choice: number | null, ms: number) => void }) {
  const [startedAt] = useState(() => Date.now())
  const left = useRemainingMs(startedAt, KAHOOT_LIMIT_MS)
  const fired = useRef(false)

  useEffect(() => {
    if (left > 0 || fired.current) return
    fired.current = true
    onAnswer(q, null, KAHOOT_LIMIT_MS)
  }, [left, q, onAnswer])

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-2xl font-semibold text-balance">{q.variant.question_text}</h2>
        <Countdown ms={left} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {q.variant.choices.map((c, idx) => (
          <ShapeTile
            key={idx} index={idx} label={c} disabled={busy}
            onClick={() => { fired.current = true; onAnswer(q, idx, Date.now() - startedAt) }}
          />
        ))}
      </div>
    </div>
  )
}
