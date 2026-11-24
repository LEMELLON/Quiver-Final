import Link from 'next/link'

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
    <form action={action} className="card mx-auto max-w-sm space-y-4">
      <h1 className="text-2xl font-bold text-balance">{title}</h1>
      {next && <input type="hidden" name="next" value={next} />}
      <div>
        <label htmlFor="email" className="mb-1 block text-sm font-medium">Username or email</label>
        <input id="email" name="email" type="text" required autoComplete="username" className="input" />
      </div>
      <div>
        <label htmlFor="password" className="mb-1 block text-sm font-medium">Password</label>
        <input id="password" name="password" type="password" required minLength={6} autoComplete="current-password" className="input" />
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <button className="btn w-full">{submit}</button>
      <Link href={alt.href} className="block text-sm text-blue-700 underline">{alt.text}</Link>
    </form>
  )
}
