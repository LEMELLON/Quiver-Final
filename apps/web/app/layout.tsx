import type { Metadata } from 'next'
import Link from 'next/link'
import { db } from '@/lib/db'
import { logout } from './auth/actions'
import './globals.css'

export const metadata: Metadata = { title: 'Quiver' }

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { data: { user } } = await (await db()).auth.getUser()
  return (
    <html lang="en">
      <body className="min-h-dvh bg-gray-50 text-gray-900">
        <header className="flex items-center justify-between border-b border-gray-300 bg-white px-6 py-3">
          <Link href="/repo" className="text-xl font-bold">Quiver</Link>
          {user && (
            <nav className="flex items-center gap-4">
              <Link href="/scan" className="text-sm font-medium text-blue-700 underline">Scan exam</Link>
              <form action={logout}>
                <button className="btn">Log out</button>
              </form>
            </nav>
          )}
        </header>
        <main className="mx-auto max-w-4xl p-6 has-[[data-wide]]:max-w-none">{children}</main>
      </body>
    </html>
  )
}
