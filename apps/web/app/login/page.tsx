import { AuthForm } from '../auth-form'
import { login } from '../auth/actions'

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; next?: string }> }) {
  const { error, next } = await searchParams
  return (
    <AuthForm title="Log in" action={login} submit="Log in" error={error} next={next}
      alt={{ href: '/signup', text: 'Need an account? Sign up' }} />
  )
}
