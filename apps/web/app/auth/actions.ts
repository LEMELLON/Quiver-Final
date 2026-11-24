'use server'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { safeNext } from '@/lib/safe-next'
import { toEmail } from '@/lib/to-email'

const fail = (path: string, message: string): never => redirect(`${path}?error=${encodeURIComponent(message)}`)

function credentials(form: FormData, path: string) {
  const email = toEmail(String(form.get('email') ?? ''))
  if (!email) fail(path, 'Username must be 3–32 letters, numbers, dot, dash or underscore')
  return { email: email as string, password: String(form.get('password') ?? '') }
}

export async function login(form: FormData) {
  const next = safeNext(String(form.get('next') ?? ''))
  const { error } = await (await db()).auth.signInWithPassword(credentials(form, '/login'))
  if (error) fail('/login', error.message)
  redirect(next)
}

export async function signup(form: FormData) {
  const base = process.env.NEXT_PUBLIC_WEB_URL ?? (await headers()).get('origin') ?? 'http://localhost:3000'
  const { data, error } = await (await db()).auth.signUp({
    ...credentials(form, '/signup'),
    options: { emailRedirectTo: `${base}/auth/callback` },
  })
  if (error) fail('/signup', error.message)
  if (data.session) redirect('/repo')
  redirect('/signup?sent=1')
}

export async function logout() {
  await (await db()).auth.signOut()
  redirect('/login')
}
