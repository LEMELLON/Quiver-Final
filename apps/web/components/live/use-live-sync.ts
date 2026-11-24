'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { createOperationalBrowserClient } from '@quiver/db/operational'

type Client = ReturnType<typeof createOperationalBrowserClient>
export type LiveMessage = 'advance' | 'answered'

export type LiveQuestion = {
  position: number
  question_id: string
  variant: { id: string; variant_type: string; question_text: string; choices: string[] }
  question_started_at: string
  time_limit_s: number
}
export type LiveSession = { status: 'lobby' | 'active' | 'finished'; pin_code: string; current_question_index: number; question_started_at: string | null }
export type Participant = { nickname: string; score: number; current_streak: number; user_id: string | null }

export const normalizeQuestion = (raw: unknown): LiveQuestion | null => {
  const q = raw as LiveQuestion | null
  return q ? { ...q, variant: { ...q.variant, choices: (q.variant.choices ?? []).map(String) } } : null
}

/** Shared host/player state: one DB read (source of truth) plus the broadcast/poll nudges below. `session` is null until first load. */
export function useLiveGame(sb: Client, liveSessionId: string) {
  const [session, setSession] = useState<LiveSession | null>(null)
  const [players, setPlayers] = useState<Participant[]>([])
  const [question, setQuestion] = useState<LiveQuestion | null>(null)

  const refetch = useCallback(async () => {
    const [s, p, q] = await Promise.all([
      sb.from('live_sessions').select('status, pin_code, current_question_index, question_started_at').eq('id', liveSessionId).single(),
      sb.from('live_participants').select('nickname, score, current_streak, user_id').eq('live_session_id', liveSessionId).order('score', { ascending: false }),
      sb.rpc('get_live_question', { p_live_session_id: liveSessionId }),
    ])
    if (s.data) setSession(s.data as LiveSession)
    if (p.data) setPlayers(p.data)
    if (!q.error) setQuestion(normalizeQuestion(q.data))
  }, [sb, liveSessionId])

  const send = useLiveSync(sb, liveSessionId, refetch)
  return { session, players, question, refetch, send }
}

const POLL_UNSUBSCRIBED_MS = 3000
const POLL_SAFETY_MS = 15000

/**
 * Broadcast on `live:<id>` is only a nudge: every message triggers `refetch`, which reads the DB (source of truth).
 * While the channel is not SUBSCRIBED we poll every 3s; once subscribed a slow poll covers dropped messages.
 */
export function useLiveSync(sb: Client, liveSessionId: string, refetch: () => void) {
  const [subscribed, setSubscribed] = useState(false)
  const channel = useRef<ReturnType<Client['channel']> | null>(null)
  const latest = useRef(refetch)
  useEffect(() => { latest.current = refetch })

  useEffect(() => {
    const ch = sb.channel(`live:${liveSessionId}`)
    ch.on('broadcast', { event: 'msg' }, () => latest.current()).subscribe((status) => setSubscribed(status === 'SUBSCRIBED'))
    channel.current = ch
    return () => {
      channel.current = null
      void sb.removeChannel(ch)
    }
  }, [sb, liveSessionId])

  useEffect(() => {
    latest.current() // initial load, and a catch-up whenever the channel state changes
    const id = setInterval(() => latest.current(), subscribed ? POLL_SAFETY_MS : POLL_UNSUBSCRIBED_MS)
    return () => clearInterval(id)
  }, [subscribed])

  return useCallback((type: LiveMessage) => {
    void channel.current?.send({ type: 'broadcast', event: 'msg', payload: { type } })
  }, [])
}
