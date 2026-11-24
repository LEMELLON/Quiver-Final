import Link from 'next/link'
import { isSuperadmin, requireAdmin } from '@/lib/require-admin'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await requireAdmin()
  return (
    <>
      {(await isSuperadmin(supabase)) && (
        <nav className="mx-auto flex max-w-5xl gap-4 px-4 pt-4 text-sm md:px-8">
          <Link href="/" className="text-blue-700 underline">Dashboard</Link>
          <Link href="/manage" className="text-blue-700 underline">Manage</Link>
        </nav>
      )}
      {children}
    </>
  )
}
