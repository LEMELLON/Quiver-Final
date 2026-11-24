'use server'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { db } from '@/lib/db'
import { safeNext } from '@/lib/safe-next'

const fail = (path: string, message: string): never => redirect(`${path}?error=${encodeURIComponent(message)}`)

function credentials(form: FormData) {
  return { email: String(form.get('email') ?? '').trim(), password: String(form.get('password') ?? '') }
}

export async function login(form: FormData) {
  const next = safeNext(String(form.get('next') ?? ''))
  const { error } = await (await db()).auth.signInWithPassword(credentials(form))
  if (error) fail('/login', error.message)
  redirect(next)
}

export async function signup(form: FormData) {
  const base = process.env.NEXT_PUBLIC_WEB_URL ?? (await headers()).get('origin') ?? 'http://localhost:3000'
  const { error } = await (await db()).auth.signUp({
    ...credentials(form),
    options: { emailRedirectTo: `${base}/auth/callback` },
  })
  if (error) fail('/signup', error.message)
  redirect('/signup?sent=1')
}

export async function logout() {
  await (await db()).auth.signOut()
  redirect('/login')
}
