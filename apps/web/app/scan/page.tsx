import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { Scanner } from '@/components/scan/scanner'

export default async function ScanPage() {
  const { data: { user } } = await (await db()).auth.getUser()
  if (!user) redirect('/login?next=/scan')
  return <Scanner userId={user.id} />
}
