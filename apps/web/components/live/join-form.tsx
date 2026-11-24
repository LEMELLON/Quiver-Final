'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createOperationalBrowserClient } from '@quiver/db/operational'
import { friendlyError } from '@/lib/taker'
import { track } from '@/lib/track'
import { ErrorLine } from '@/components/taker/shared'

export function JoinForm({ userId, defaultPin }: { userId: string; defaultPin: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const pin = String(f.get('pin') ?? '').trim()
    setBusy(true)
    setError('')
    const sb = createOperationalBrowserClient()
    const { error: err } = await sb.rpc('join_live_session', { p_pin: pin, p_nickname: String(f.get('nickname') ?? '').trim() })
    if (err) {
      setError(friendlyError(err.message))
      return setBusy(false)
    }
    track(sb, { userId, subjectId: null, event: 'live.join', route: '/live' })
    router.push(`/live/${pin}`)
  }

  return (
    <form onSubmit={onSubmit} className="card mx-auto max-w-sm space-y-4">
      <h1 className="text-2xl font-bold text-balance">Join a live game</h1>
      {error && <ErrorLine msg={error} />}
      <div>
        <label htmlFor="pin" className="mb-1 block text-sm font-medium">Game PIN</label>
        <input id="pin" name="pin" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} defaultValue={defaultPin} autoComplete="off" className="input tabular-nums" />
      </div>
      <div>
        <label htmlFor="nickname" className="mb-1 block text-sm font-medium">Nickname</label>
        <input id="nickname" name="nickname" required maxLength={24} autoComplete="nickname" className="input" />
      </div>
      <button className="btn w-full" disabled={busy}>{busy ? 'Joining...' : 'Join'}</button>
    </form>
  )
}
