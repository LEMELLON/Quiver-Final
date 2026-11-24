import { notFound, redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { parseTakerQuiz } from '@/lib/taker'
import { HostView } from '@/components/live/host-view'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function HostPage({ params }: { params: Promise<{ liveSessionId: string }> }) {
  const { liveSessionId } = await params
  if (!UUID.test(liveSessionId)) notFound()
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: session } = await supabase.from('live_sessions').select('quiz_id, pin_code, host_user_id').eq('id', liveSessionId).maybeSingle()
  if (!session || session.host_user_id !== user.id) notFound()

  const { data } = await supabase.rpc('get_taker_quiz', { p_quiz_id: session.quiz_id })
  const total = parseTakerQuiz(data).questions.length
  return <HostView liveSessionId={liveSessionId} total={total} initialPin={session.pin_code} />
}
