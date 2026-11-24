import Link from 'next/link'
import { recommendTier, retireCandidates, type MasteryRow } from '@/lib/ta'
import type { QuestionInfo, ScheduleRow } from '@/lib/ta-data'
import { generateSchedule, setRetired, setScheduleStatus } from '@/app/repo/actions'

function Hidden({ subjectId, name, value }: { subjectId: string; name?: string; value?: string }) {
  return (
    <>
      <input type="hidden" name="subjectId" value={subjectId} />
      {name && <input type="hidden" name={name} value={value} />}
    </>
  )
}

export function TaPanel({
  subjectId, rows, questions, quizzes, pending,
}: {
  subjectId: string
  rows: MasteryRow[]
  questions: Map<string, QuestionInfo>
  quizzes: { id: string; title: string }[]
  pending: ScheduleRow[]
}) {
  const rec = recommendTier(rows.filter((r) => !r.retired_by_user))
  const candidates = retireCandidates(rows)
  const retired = rows.filter((r) => r.retired_by_user)
  const title = new Map(quizzes.map((q) => [q.id, q.title]))

  return (
    <section className="card space-y-6" aria-labelledby="ta-title">
      <h2 id="ta-title" className="text-2xl font-semibold">Teaching Assistant</h2>
      {quizzes.length === 0 ? (
        <p className="text-gray-700">Create or import a quiz, then take it to get recommendations.</p>
      ) : (
        <>
          <div>
            <h3 className="font-semibold">Next tier to practice</h3>
            <p><span className="text-xl font-bold tabular-nums">Tier {rec.tier}</span> <span className="text-gray-700">{rec.reason}</span></p>
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold">Ready to retire</h3>
            {candidates.length ? (
              <ul className="space-y-2">
                {candidates.map((r) => (
                  <li key={r.question_id} className="flex flex-wrap items-center gap-2">
                    <span className="max-w-prose truncate">{questions.get(r.question_id)?.text}</span>
                    <form action={setRetired}>
                      <Hidden subjectId={subjectId} name="questionId" value={r.question_id} />
                      <input type="hidden" name="retired" value="true" />
                      <button className="btn" aria-label={`Retire: ${questions.get(r.question_id)?.text}`}>Retire</button>
                    </form>
                  </li>
                ))}
              </ul>
            ) : <p className="text-gray-700">Nothing yet. Questions appear here after 3 correct answers at a stable interval.</p>}
            {retired.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm">Retired questions ({retired.length})</summary>
                <ul className="mt-2 space-y-2">
                  {retired.map((r) => (
                    <li key={r.question_id} className="flex flex-wrap items-center gap-2">
                      <span className="max-w-prose truncate">{questions.get(r.question_id)?.text}</span>
                      <form action={setRetired}>
                        <Hidden subjectId={subjectId} name="questionId" value={r.question_id} />
                        <input type="hidden" name="retired" value="false" />
                        <button className="btn" aria-label={`Unretire: ${questions.get(r.question_id)?.text}`}>Unretire</button>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="font-semibold">Study schedule</h3>
            {pending.length ? (
              <ul className="space-y-2">
                {pending.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2">
                    <span className="tabular-nums">{new Date(p.scheduled_for).toLocaleDateString('en-CA')}</span>
                    <span className="text-pretty">{p.reason}{p.target_tier ? ` (Tier ${p.target_tier})` : ''}</span>
                    {p.quiz_id && title.has(p.quiz_id) && <Link href={`/taker/${p.quiz_id}`} className="text-blue-700 underline">Take</Link>}
                    {(['completed', 'dismissed'] as const).map((status) => (
                      <form key={status} action={setScheduleStatus}>
                        <Hidden subjectId={subjectId} name="itemId" value={p.id} />
                        <input type="hidden" name="status" value={status} />
                        <button className="btn bg-gray-800 hover:bg-gray-900">{status === 'completed' ? 'Complete' : 'Dismiss'}</button>
                      </form>
                    ))}
                  </li>
                ))}
              </ul>
            ) : <p className="text-gray-700">No pending items.</p>}
            <form action={generateSchedule}>
              <Hidden subjectId={subjectId} />
              <button className="btn">Generate schedule</button>
            </form>
          </div>
        </>
      )}
    </section>
  )
}
