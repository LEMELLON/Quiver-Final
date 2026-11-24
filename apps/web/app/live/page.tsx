import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { JoinForm } from '@/components/live/join-form'

export default async function LivePage({ searchParams }: { searchParams: Promise<{ pin?: string }> }) {
  const { pin } = await searchParams
  const { data: { user } } = await (await db()).auth.getUser()
  if (!user) redirect('/login?next=/live')
  return <JoinForm userId={user.id} defaultPin={/^\d{6}$/.test(pin ?? '') ? pin! : ''} />
}
