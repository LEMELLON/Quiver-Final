import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import Link from 'next/link'
import { BookOpen, LogOut, QrCode, Radio, Sparkles } from 'lucide-react'
import { db } from '@/lib/db'
import { logout } from './auth/actions'
import './globals.css'

const inter = Inter({ subsets: ['latin'] })
export const metadata: Metadata = { title: 'Quiver — AI Quiz & Reviewer Studio' }

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { data: { user } } = await (await db()).auth.getUser()
  return (
    <html lang="en" className={inter.className}>
      <body className="min-h-dvh bg-slate-50 text-slate-900">
        <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-2.5 sm:px-6">
            <Link href="/repo" className="flex items-center gap-2 text-lg font-bold tracking-tight text-slate-900">
              <span className="inline-flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
                <Sparkles className="size-4" />
              </span>
              Quiver
            </Link>
            {user && (
              <nav className="flex items-center gap-2 sm:gap-3">
                <Link href="/repo" className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                  <BookOpen className="size-4 text-indigo-600" />
                  <span className="hidden sm:inline">Subjects</span>
                </Link>
                <Link href="/live" className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                  <Radio className="size-4 text-emerald-600" />
                  <span className="hidden sm:inline">Join live</span>
                </Link>
                <Link href="/scan" className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900">
                  <QrCode className="size-4 text-slate-600" />
                  <span className="hidden sm:inline">Scan exam</span>
                </Link>
                <form action={logout}>
                  <button className="btn-secondary px-2.5 py-1.5 text-xs sm:text-sm">
                    <LogOut className="size-3.5" />
                    <span className="hidden sm:inline">Log out</span>
                  </button>
                </form>
              </nav>
            )}
          </div>
        </header>
        <main className="mx-auto max-w-5xl p-4 sm:p-6 has-[[data-wide]]:max-w-none has-[[data-wide]]:p-3 sm:has-[[data-wide]]:p-4">{children}</main>
      </body>
    </html>
  )
}
