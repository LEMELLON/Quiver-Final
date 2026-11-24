import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { createWarehouseServerClient } from '@quiver/db/warehouse'

async function login(formData: FormData) {
  'use server'
  const supabase = createWarehouseServerClient(await cookies())
  const { error } = await supabase.auth.signInWithPassword({
    email: String(formData.get('email')),
    password: String(formData.get('password')),
  })
  if (error) redirect('/login?error=invalid')
  const { data: isAdmin } = await supabase.schema('admin_ops').rpc('is_platform_admin')
  if (isAdmin !== true) {
    await supabase.auth.signOut()
    redirect('/login?error=not_admin')
  }
  redirect('/')
}

const messages: Record<string, string> = {
  invalid: 'Invalid email or password.',
  not_admin: 'This account is not a platform admin.',
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams
  const message = error ? messages[error] : undefined
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm place-items-center p-4">
      <form action={login} className="card flex w-full flex-col gap-4">
        <div className="space-y-1 text-center">
          <div className="mx-auto inline-flex size-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <ShieldCheck className="size-5" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Quiver Admin</h1>
          <p className="text-xs text-slate-500">Isolated Data Warehouse &amp; AQG Telemetry</p>
        </div>
        {message && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{message}</p>}
        <input className="input" name="email" type="email" placeholder="Admin email" aria-label="Email" required autoComplete="email" />
        <input className="input" name="password" type="password" placeholder="Password" aria-label="Password" required autoComplete="current-password" />
        <button className="btn w-full">Sign in</button>
      </form>
    </main>
  )
}
