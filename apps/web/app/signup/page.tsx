import { AuthForm } from '../auth-form'
import { signup } from '../auth/actions'

export default async function Signup({ searchParams }: { searchParams: Promise<{ error?: string; sent?: string }> }) {
  const { error, sent } = await searchParams
  if (sent) return <p role="status" className="card mx-auto max-w-sm">Check your email to confirm your account.</p>
  return (
    <AuthForm title="Sign up" action={signup} submit="Sign up" error={error}
      alt={{ href: '/login', text: 'Have an account? Log in' }} />
  )
}
