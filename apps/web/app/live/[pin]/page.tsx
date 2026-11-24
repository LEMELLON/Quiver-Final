import { notFound, redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { PlayerView } from '@/components/live/player-view'

export default async function PlayerPage({ params }: { params: Promise<{ pin: string }> }) {
  const { pin } = await params
  if (!/^\d{6}$/.test(pin)) notFound()
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(`/live/${pin}`)}`)

  // RLS only exposes sessions to host and participants, so a visitor who has not joined yet is sent to the join form.
  const { data: session } = await supabase.from('live_sessions').select('id, host_user_id').eq('pin_code', pin).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!session) redirect(`/live?pin=${pin}`)
  if (session.host_user_id === user.id) redirect(`/live/host/${session.id}`)

  return <PlayerView liveSessionId={session.id} userId={user.id} />
}
