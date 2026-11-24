'use client'
import { useState } from 'react'
import { AlreadyAnswered, finishSession, grade, groupBySection, isAnswered, type Answer, type Graded, type Rpc, type TakerQuiz } from '@/lib/taker'
import { AnswerInput, ErrorLine, Explanation } from './shared'

type Summary = { score: number; accuracy: number | null; attempts: number }
// recorded: the server already holds this answer (retry after 'already answered'); the stored result is not available.
type Result = { kind: 'graded'; g: Graded } | { kind: 'recorded' } | { kind: 'error'; msg: string }

export function NormalQuiz({ sb, quiz, sessionId, onExit }: { sb: Rpc; quiz: TakerQuiz; sessionId: string; onExit: () => void }) {
  const groups = groupBySection(quiz)
  const [step, setStep] = useState(0) // 0..groups.length-1 = sections, groups.length = review
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [results, setResults] = useState<Record<string, Result>>({})
  const [summary, setSummary] = useState<Summary | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const all = groups.flatMap((g) => g.questions)
  const offsets = groups.map((_, gi) => groups.slice(0, gi).reduce((n, g) => n + g.questions.length, 0)) // continuous numbering
  const answered = (id: string) => isAnswered(all.find((q) => q.id === id)!.variant.variant_type, answers[id])

  async function submit() {
    setSubmitting(true)
    setError('')
    const todo = all.filter((q) => results[q.id]?.kind !== 'graded' && results[q.id]?.kind !== 'recorded')
    const settled = await Promise.all(todo.map(async (q): Promise<[string, Result]> => {
      try {
        const g = await grade(sb, { sessionId, mode: 'normal' }, q, answered(q.id) ? { kind: 'answer', answer: answers[q.id] } : { kind: 'skip' })
        return [q.id, { kind: 'graded', g }]
      } catch (e) {
        if (e instanceof AlreadyAnswered) return [q.id, { kind: 'recorded' }]
        return [q.id, { kind: 'error', msg: e instanceof Error ? e.message : 'Grading failed' }]
      }
    }))
    const next = { ...results, ...Object.fromEntries(settled) }
    setResults(next)
    if (all.every((q) => next[q.id]?.kind !== 'error')) {
      try {
        setSummary(await finishSession(sb, sessionId))
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not finish the session.')
      }
    } else {
      setError('Some answers could not be graded. Submit again to retry them.')
    }
    setSubmitting(false)
  }

  return (
    <div className="space-y-6">
      {error && <ErrorLine msg={error} />}
      {summary ? (
        <Results quiz={quiz} all={all} answers={answers} results={results} summary={summary} onExit={onExit} />
      ) : step < groups.length ? (
        <section className="space-y-4" aria-labelledby="sec-title">
          <h2 id="sec-title" className="text-2xl font-semibold text-balance">
            {groups[step].title} <span className="text-base font-normal text-gray-700 tabular-nums">({step + 1} of {groups.length})</span>
          </h2>
          {groups[step].questions.map((q, i) => (
            <div key={q.id} className="card space-y-3">
              <p className="font-medium text-pretty"><span className="tabular-nums">{offsets[step] + i + 1}.</span> {q.variant.question_text}</p>
              <AnswerInput q={q} value={answers[q.id]} onChange={(a) => setAnswers((s) => ({ ...s, [q.id]: a }))} />
            </div>
          ))}
          <div className="flex gap-2">
            <button type="button" className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}>Previous</button>
            <button type="button" className="btn" onClick={() => setStep(step + 1)}>{step === groups.length - 1 ? 'Review before submit' : 'Next section'}</button>
          </div>
        </section>
      ) : (
        <section className="card space-y-4" aria-labelledby="review-title">
          <h2 id="review-title" className="text-2xl font-semibold">Review before submit</h2>
          <p className="text-gray-700"><span className="tabular-nums">{all.filter((q) => answered(q.id)).length}</span> of <span className="tabular-nums">{all.length}</span> answered. Unanswered questions are graded as skipped.</p>
          {groups.map((g, gi) => (
            <div key={g.id ?? 'none'}>
              <h3 className="font-semibold">{g.title}</h3>
              <ul className="space-y-1">
                {g.questions.map((q, i) => (
                  <li key={q.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className={answered(q.id) ? 'text-green-800' : 'text-red-700'}>{answered(q.id) ? 'Answered' : 'Unanswered'}</span>
                    <span className="truncate"><span className="tabular-nums">{offsets[gi] + i + 1}.</span> {q.variant.question_text}</span>
                    <button type="button" className="text-blue-700 underline" onClick={() => setStep(gi)}>Go to section</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="flex gap-2">
            <button type="button" className="btn" onClick={() => setStep(groups.length - 1)}>Back</button>
            <button type="button" className="btn" disabled={submitting} onClick={submit}>{submitting ? 'Submitting...' : 'Submit quiz'}</button>
          </div>
        </section>
      )}
    </div>
  )
}

function Results({
  all, answers, results, summary, onExit,
}: { quiz: TakerQuiz; all: TakerQuiz['questions']; answers: Record<string, Answer>; results: Record<string, Result>; summary: Summary; onExit: () => void }) {
  return (
    <section className="space-y-4" aria-labelledby="results-title">
      <h2 id="results-title" className="text-2xl font-semibold">Results</h2>
      <p className="text-lg">
        Score <span className="font-bold tabular-nums">{summary.score}</span> of <span className="tabular-nums">{summary.attempts}</span>
        {summary.accuracy !== null && <> ({Math.round(summary.accuracy * 100)}% of answered)</>}
      </p>
      <ol className="space-y-3">
        {all.map((q, i) => {
          const r = results[q.id]
          return (
            <li key={q.id} className="card space-y-2">
              <p className="font-medium text-pretty"><span className="tabular-nums">{i + 1}.</span> {q.variant.question_text}</p>
              <p className="text-sm text-gray-700">
                Your answer: {answerLabel(q, answers[q.id])}
              </p>
              {r?.kind === 'graded' && <Explanation g={r.g} />}
              {r?.kind === 'recorded' && <p className="text-sm text-gray-700">Answer recorded.</p>}
            </li>
          )
        })}
      </ol>
      <button type="button" className="btn" onClick={onExit}>Back to modes</button>
    </section>
  )
}

function answerLabel(q: TakerQuiz['questions'][number], a: Answer | undefined) {
  if (!a || !isAnswered(q.variant.variant_type, a)) return 'Skipped'
  if (a.text !== undefined) return a.text
  if (a.indices) return a.indices.map((i) => q.variant.choices[i]).join(', ')
  return q.variant.choices[a.index!]
}
