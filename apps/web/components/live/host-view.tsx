'use client'
import { useState } from 'react'
import Link from 'next/link'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { Countdown, ErrorLine, ShapeTile, useRemainingMs } from '@/components/taker/shared'
import { friendlyError } from '@/lib/taker'
import { useLiveGame, type Participant } from './use-live-sync'

export function Leaderboard({ rows, me }: { rows: Participant[]; me?: string }) {
  if (rows.length === 0) return <p className="text-gray-700">No players yet.</p>
  return (
    <ol className="space-y-1">
      {rows.map((p, i) => (
        <li key={p.user_id} className={`flex justify-between rounded-md border border-gray-300 bg-white px-3 py-2 ${p.user_id === me ? 'font-bold' : ''}`}>
          <span><span className="tabular-nums">{i + 1}.</span> {p.nickname}</span>
          <span className="tabular-nums">{p.score}{p.current_streak > 1 && ` (streak ${p.current_streak})`}</span>
        </li>
      ))}
    </ol>
  )
}

export function HostView({ liveSessionId, total, initialPin }: { liveSessionId: string; total: number; initialPin: string }) {
  const [sb] = useState(() => createOperationalBrowserClient())
  const { session, players, question, refetch, send } = useLiveGame(sb, liveSessionId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function advance() {
    setBusy(true)
    setError('')
    const { error: err } = await sb.rpc('advance_live_session', { p_live_session_id: liveSessionId })
    if (err) setError(friendlyError(err.message))
    else send('advance')
    await refetch()
    setBusy(false)
  }

  const pin = session?.pin_code ?? initialPin
  const startedAt = question ? Date.parse(question.question_started_at) : null
  const left = useRemainingMs(startedAt, (question?.time_limit_s ?? 0) * 1000)

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-gray-700">Game PIN (join at /live)</p>
          <p className="text-5xl font-bold tabular-nums" aria-label={`PIN ${pin.split('').join(' ')}`}>{pin}</p>
        </div>
        <Link href="/repo" className="text-blue-700 underline">Leave host screen</Link>
      </header>
      {error && <ErrorLine msg={error} />}

      {session?.status === 'lobby' && (
        <section className="card space-y-4" aria-labelledby="lobby">
          <h1 id="lobby" className="text-2xl font-semibold">Lobby</h1>
          <p className="text-gray-700"><span className="tabular-nums">{players.length}</span> players joined. <span className="tabular-nums">{total}</span> questions.</p>
          <ul className="flex flex-wrap gap-2">
            {players.map((p) => <li key={p.user_id} className="rounded-full border border-gray-400 bg-white px-3 py-1">{p.nickname}</li>)}
          </ul>
          <button type="button" className="btn" disabled={busy || players.length === 0} onClick={advance}>
            {players.length === 0 ? 'Waiting for players' : 'Start game'}
          </button>
        </section>
      )}

      {session?.status === 'active' && question && (
        <section className="space-y-4" aria-labelledby="live-q">
          <div className="flex items-start justify-between gap-4">
            <h1 id="live-q" className="text-3xl font-bold text-balance">
              <span className="text-lg font-normal tabular-nums">Question {question.position + 1} of {total}</span><br />
              {question.variant.question_text}
            </h1>
            <Countdown ms={left} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {question.variant.choices.slice(0, 4).map((c, i) => <ShapeTile key={i} index={i} label={c} />)}
          </div>
          <button type="button" className="btn" disabled={busy} onClick={advance}>
            {(session?.current_question_index ?? 0) + 1 >= total ? 'Finish game' : 'Next question'}
          </button>
        </section>
      )}

      {session?.status === 'finished' && <h1 className="text-3xl font-bold">Game over</h1>}

      <section className="space-y-2" aria-labelledby="board">
        <h2 id="board" className="text-xl font-semibold">Leaderboard</h2>
        <Leaderboard rows={players} />
      </section>
    </div>
  )
}
