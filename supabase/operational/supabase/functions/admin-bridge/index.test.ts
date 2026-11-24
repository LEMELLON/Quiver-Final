import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Deno edge function: stub the Deno global and the esm.sh import, capture the handler passed to Deno.serve.
const { env, serve } = vi.hoisted(() => ({ env: {} as Record<string, string>, serve: vi.fn() }))
vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] }, serve })
vi.mock('https://esm.sh/@supabase/supabase-js@2', () => ({ createClient: () => ({}) }))

let handler: (req: Request) => Promise<Response>
beforeAll(async () => {
  await import('./index')
  handler = serve.mock.calls[0]![0]
})

const U = '11111111-1111-4111-8111-111111111111'
const call = (body: unknown, secret: string | null = 's3') =>
  handler(new Request('http://x', { method: 'POST', headers: secret ? { 'x-dw-sync-secret': secret } : {}, body: JSON.stringify(body) }))

describe('admin-bridge', () => {
  beforeEach(() => {
    env.DW_SYNC_SHARED_SECRET = 's3'
  })
  it('401 on wrong/missing secret or unset env secret', async () => {
    expect((await call({ action: 'list_users' }, 'bad')).status).toBe(401)
    expect((await call({ action: 'list_users' }, null)).status).toBe(401)
    env.DW_SYNC_SHARED_SECRET = ''
    expect((await call({ action: 'list_users' }, '')).status).toBe(401)
    expect((await call({ action: 'list_users' }, 'x')).status).toBe(401)
  })
  it('405 on non-POST', async () => {
    expect((await handler(new Request('http://x'))).status).toBe(405)
  })
  it('400 on unknown action', async () => {
    expect((await call({ action: 'nope' })).status).toBe(400)
  })
  it('400 on non-UUID id for deletes', async () => {
    expect((await call({ action: 'delete_user', id: 'abc' })).status).toBe(400)
    expect((await call({ action: 'delete_quiz' })).status).toBe(400)
    expect((await call({ action: 'delete_subject', id: `${U}; drop` })).status).toBe(400)
  })
})
