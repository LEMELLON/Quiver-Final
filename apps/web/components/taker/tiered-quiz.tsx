'use client'
import { useEffect, useRef, useState } from 'react'
import { finishSession, grade, isAnswered, type Answer, type Graded, type Rpc, type TakerQuestion, type TakerQuiz } from '@/lib/taker'
import { LEVEL_LABEL, levelRules, nextStep, tierStats, accuracy, type Answered, type Level } from '@/lib/tiers'
import { AnswerInput, Countdown, ErrorLine, Explanation, useRemainingMs } from './shared'

type Entry = Answered & { q: TakerQuestion; g: Graded; answer: Answer | undefined }

export function TieredQuiz({
  sb, quiz, sessionId, level, onExit,
}: { sb: Rpc; quiz: TakerQuiz; sessionId: string; level: Level; onExit: () => void }) {
  const rules = levelRules(level)
  const [entries, setEntries] = useState<Entry[]>([])
  const [pending, setPending] = useState<Entry | null>(null) // instant-feedback result awaiting "Next"
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [finished, setFinished] = useState(false)

  const step = nextStep(quiz.questions, level, entries, quiz.quiz.id)

  async function submit(q: TakerQuestion, answer: Answer | undefined, timeMs: number) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const input = answer && isAnswered(q.variant.variant_type, answer)
        ? ({ kind: 'answer', answer, timeMs } as const)
        : ({ kind: 'skip', timeMs } as const)
      const g = await grade(sb, { sessionId, mode: 'tiered', examLevel: level }, q, input)
      const entry: Entry = { questionId: q.id, tier: q.tier, correct: g.is_correct, q, g, answer }
      setEntries((s) => [...s, entry])
      if (rules.feedback === 'instant') setPending(entry)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Grading failed')
    }
    setBusy(false)
  }

  // Close the session once, when the last question has been answered and any feedback dismissed.
  const closed = useRef(false)
  useEffect(() => {
    if (step.kind !== 'done' || pending || closed.current) return
    closed.current = true
    finishSession(sb, sessionId).catch((e) => setError(e instanceof Error ? e.message : 'Could not finish the session.')).finally(() => setFinished(true))
  }, [step.kind, pending, sb, sessionId])

  if (pending) {
    return (
      <div className="space-y-4">
        <p className="font-medium text-pretty">{pending.q.variant.question_text}</p>
        <Explanation g={pending.g} />
        <button type="button" className="btn" onClick={() => setPending(null)}>Next</button>
      </div>
    )
  }

  if (step.kind === 'done') {
    return (
      <section className="space-y-4" aria-labelledby="tier-results">
        <h2 id="tier-results" className="text-2xl font-semibold">{LEVEL_LABEL[level]}: results</h2>
        {error && <ErrorLine msg={error} />}
        <ul className="space-y-1">
          {[1, 2, 3].filter((t) => t <= rules.maxTier).map((t) => {
            const s = tierStats(entries, t)
            return s.answered > 0 && (
              <li key={t}>Tier {t}: <span className="tabular-nums">{s.correct}/{s.answered}</span> ({Math.round(accuracy(s) * 100)}%)</li>
            )
          })}
        </ul>
        <p className="text-gray-700">
          {step.stoppedAtTier === null
            ? 'You cleared every tier available at this level.'
            : `Tier ${step.stoppedAtTier} did not reach 80%. Practice it again to advance.`}
          {level === 1 && ' Level 1 does not affect your mastery.'}
        </p>
        {rules.feedback === 'end' && (
          <ol className="space-y-3">
            {entries.map((e, i) => (
              <li key={e.questionId} className="card space-y-2">
                <p className="font-medium text-pretty"><span className="tabular-nums">{i + 1}.</span> {e.q.variant.question_text}</p>
                <Explanation g={e.g} />
              </li>
            ))}
          </ol>
        )}
        <button type="button" className="btn" disabled={!finished} onClick={onExit}>Back to modes</button>
      </section>
    )
  }

  return (
    <div className="space-y-4">
      {error && <ErrorLine msg={error} />}
      <QuestionStep key={step.question.id} q={step.question} tier={step.tier} count={entries.length + 1} timerS={rules.timerS} busy={busy} onSubmit={submit} />
    </div>
  )
}

function QuestionStep({
  q, tier, count, timerS, busy, onSubmit,
}: { q: TakerQuestion; tier: number; count: number; timerS: number | null; busy: boolean; onSubmit: (q: TakerQuestion, a: Answer | undefined, ms: number) => void }) {
  const [answer, setAnswer] = useState<Answer>()
  const [startedAt] = useState(() => Date.now())
  const limitMs = (timerS ?? 0) * 1000
  const left = useRemainingMs(timerS === null ? null : startedAt, limitMs)
  const fired = useRef(false)

  useEffect(() => {
    if (timerS === null || left > 0 || fired.current) return
    fired.current = true
    onSubmit(q, answer, limitMs)
  }, [left, timerS, q, answer, limitMs, onSubmit])

  return (
    <div className="card space-y-4">
      <div className="flex items-center justify-between text-sm text-gray-700">
        <span>Question <span className="tabular-nums">{count}</span> / Tier <span className="tabular-nums">{tier}</span></span>
        {timerS !== null && <Countdown ms={left} />}
      </div>
      <p className="font-medium text-pretty">{q.variant.question_text}</p>
      <AnswerInput q={q} value={answer} onChange={setAnswer} disabled={busy} />
      <button type="button" className="btn" disabled={busy} onClick={() => { fired.current = true; onSubmit(q, answer, Date.now() - startedAt) }}>
        {busy ? 'Grading...' : 'Submit answer'}
      </button>
    </div>
  )
}
