import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { bridge } from './bridge'

describe('bridge', () => {
  beforeEach(() => {
    vi.stubEnv('ADMIN_BRIDGE_URL', 'http://bridge.test/fn')
    vi.stubEnv('DW_SYNC_SHARED_SECRET', 's3cret')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('throws when env missing', async () => {
    vi.stubEnv('ADMIN_BRIDGE_URL', '')
    await expect(bridge('list_users')).rejects.toThrow('not set')
  })
  it('posts with secret header and returns data', async () => {
    const f = vi.fn(async () => Response.json({ data: [1] }))
    vi.stubGlobal('fetch', f)
    expect(await bridge('delete_user', 'x')).toEqual([1])
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://bridge.test/fn')
    expect((init.headers as Record<string, string>)['x-dw-sync-secret']).toBe('s3cret')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(JSON.parse(init.body as string)).toEqual({ action: 'delete_user', id: 'x' })
  })
  it('throws on non-OK', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'unauthorized' }, { status: 401 })))
    await expect(bridge('list_users')).rejects.toThrow('unauthorized')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 502 })))
    await expect(bridge('list_users')).rejects.toThrow('502')
  })
})
