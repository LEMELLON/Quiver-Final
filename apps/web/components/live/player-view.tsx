'use client'
import { useState } from 'react'
import Link from 'next/link'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { Countdown, ErrorLine, ShapeTile, useRemainingMs } from '@/components/taker/shared'
import { friendlyError, isAlreadyAnswered } from '@/lib/taker'
import { Leaderboard } from './host-view'
import { useLiveGame } from './use-live-sync'

type Scored = { is_correct: boolean; points: number; score: number; streak: number }
// recorded: a reload lost the original result, so only show that the answer counted.
type Result = { questionId: string } & ({ recorded: true } | ({ recorded: false } & Scored))

export function PlayerView({ liveSessionId, userId }: { liveSessionId: string; userId: string }) {
  const [sb] = useState(() => createOperationalBrowserClient())
  const { session, players, question, refetch, send } = useLiveGame(sb, liveSessionId)
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const status = session?.status

  const startedAt = question ? Date.parse(question.question_started_at) : null
  const left = useRemainingMs(startedAt, (question?.time_limit_s ?? 0) * 1000)
  const answered = result !== null && result.questionId === question?.question_id
  const me = players.find((p) => p.user_id === userId)
  // The submit result is fresher than the next poll; scores only grow.
  const score = Math.max(me?.score ?? 0, result && !result.recorded ? result.score : 0)

  async function submit(index: number) {
    if (!question) return
    setBusy(true)
    setError('')
    const { data, error: err } = await sb.rpc('submit_live_answer', { p_live_session_id: liveSessionId, p_selected_index: index })
    if (err) {
      if (isAlreadyAnswered(err.message)) setResult({ questionId: question.question_id, recorded: true })
      else setError(friendlyError(err.message))
    } else {
      setResult({ questionId: question.question_id, recorded: false, ...(data as Scored) })
      send('answered')
      void refetch()
    }
    setBusy(false)
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <header className="flex items-center justify-between">
        <p className="font-semibold">{me?.nickname ?? 'Player'}</p>
        <p className="tabular-nums">Score <span className="font-bold">{score}</span></p>
      </header>
      {error && <ErrorLine msg={error} />}

      {status === 'lobby' && <p className="card text-lg" role="status">You are in. Waiting for the host to start the game.</p>}

      {status === 'active' && question && !answered && (
        <section className="space-y-4" aria-label="Answer controller">
          <div className="flex items-center justify-between">
            <p className="tabular-nums">Question {question.position + 1}</p>
            <Countdown ms={left} />
          </div>
          <p className="sr-only">{question.variant.question_text}</p>
          <div className="grid grid-cols-2 gap-3">
            {question.variant.choices.slice(0, 4).map((c, i) => (
              <ShapeTile key={i} index={i} size="lg" hiddenLabel={c} disabled={busy || left === 0} onClick={() => submit(i)} />
            ))}
          </div>
          {left === 0 && <p role="status" className="text-center font-semibold">Time is up</p>}
        </section>
      )}

      {status === 'active' && answered && result && (
        <section className="card space-y-2 text-center" role="status">
          {result.recorded ? (
            <p className="text-2xl font-bold">Answer already recorded</p>
          ) : (
            <>
              <p className={`text-2xl font-bold ${result.is_correct ? 'text-green-800' : 'text-red-700'}`}>{result.is_correct ? 'Correct' : 'Incorrect'}</p>
              <p className="tabular-nums">+{result.points} points / Streak {result.streak}</p>
            </>
          )}
          <p className="text-gray-700">Waiting for the next question.</p>
        </section>
      )}

      {status === 'active' && !question && <p className="card" role="status">Waiting for the next question.</p>}

      {status === 'finished' && (
        <section className="space-y-3" aria-labelledby="final">
          <h1 id="final" className="text-2xl font-semibold">Game over</h1>
          <Leaderboard rows={players} me={userId} />
          <Link href="/live" className="btn">Join another game</Link>
        </section>
      )}
    </div>
  )
}
