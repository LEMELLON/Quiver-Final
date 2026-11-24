import { beforeEach, describe, expect, it, vi } from 'vitest'

const { signUp } = vi.hoisted(() => ({ signUp: vi.fn() }))
vi.mock('@/lib/db', () => ({ db: async () => ({ auth: { signUp } }) }))
vi.mock('@/lib/safe-next', () => ({ safeNext: (s: string) => s }))
vi.mock('@/lib/to-email', () => import('../../lib/to-email')) // no '@' alias under vitest
vi.mock('next/headers', () => ({ headers: async () => new Headers({ origin: 'http://t.test' }) }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`)
  },
}))
import { signup } from './actions'

const form = (email: string) => {
  const f = new FormData()
  f.set('email', email)
  f.set('password', 'pw123456')
  return f
}

describe('signup', () => {
  beforeEach(() => signUp.mockReset())

  it('sends username as <u>@quiver.local and redirects to /repo on instant session', async () => {
    signUp.mockResolvedValue({ data: { session: {} }, error: null })
    await expect(signup(form(' Bob '))).rejects.toThrow('NEXT_REDIRECT:/repo')
    expect(signUp.mock.calls[0]![0]).toMatchObject({ email: 'bob@quiver.local', password: 'pw123456' })
  })
  it('redirects to /signup?sent=1 when no session', async () => {
    signUp.mockResolvedValue({ data: { session: null }, error: null })
    await expect(signup(form('bob'))).rejects.toThrow('NEXT_REDIRECT:/signup?sent=1')
  })
  it('redirects with error on auth error', async () => {
    signUp.mockResolvedValue({ data: {}, error: { message: 'taken' } })
    await expect(signup(form('bob'))).rejects.toThrow('NEXT_REDIRECT:/signup?error=taken')
  })
  it('rejects invalid username without calling signUp', async () => {
    await expect(signup(form('a b'))).rejects.toThrow('NEXT_REDIRECT:/signup?error=')
    expect(signUp).not.toHaveBeenCalled()
  })
})
