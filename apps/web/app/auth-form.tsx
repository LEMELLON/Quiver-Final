import Link from 'next/link'
import { Sparkles } from 'lucide-react'

type Props = {
  title: string
  action: (form: FormData) => Promise<void>
  submit: string
  error?: string
  next?: string
  alt: { href: string; text: string }
}

export function AuthForm({ title, action, submit, error, next, alt }: Props) {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-8rem)] max-w-sm flex-col justify-center">
      <form action={action} className="card space-y-5 p-6 sm:p-7">
        <div className="space-y-1.5 text-center">
          <div className="mx-auto inline-flex size-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <Sparkles className="size-5" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          <p className="text-xs text-slate-500">AI-assisted Quiz Maker, Reviewer &amp; Study Studio</p>
        </div>
        {next && <input type="hidden" name="next" value={next} />}
        <div className="space-y-1">
          <label htmlFor="email" className="block text-sm font-medium text-slate-700">Username or email</label>
          <input id="email" name="email" type="text" required autoComplete="username" placeholder="e.g. danny or you@email.com" className="input" />
        </div>
        <div className="space-y-1">
          <label htmlFor="password" className="block text-sm font-medium text-slate-700">Password</label>
          <input id="password" name="password" type="password" required minLength={6} autoComplete="current-password" placeholder="At least 6 characters" className="input" />
        </div>
        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <button className="btn w-full py-2.5">{submit}</button>
        <p className="text-center text-sm text-slate-600">
          <Link href={alt.href} className="font-medium text-indigo-600 hover:text-indigo-700 hover:underline">{alt.text}</Link>
        </p>
      </form>
    </div>
  )
}
