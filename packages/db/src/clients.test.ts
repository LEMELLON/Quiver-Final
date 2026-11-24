import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEYS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_ADMIN_SUPABASE_URL',
  'NEXT_PUBLIC_ADMIN_SUPABASE_ANON_KEY',
  'ADMIN_SUPABASE_SERVICE_ROLE_KEY',
]
const cookies = { getAll: () => [], set: () => {} }

// Modules read env at import time, so each test stubs env then imports fresh.
beforeEach(() => {
  vi.resetModules()
  KEYS.forEach((k) => vi.stubEnv(k, ''))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('operational client factory', () => {
  it('throws a clear error when env is missing', async () => {
    const m = await import('./operational')
    expect(() => m.createOperationalServerClient(cookies)).toThrow(/Missing NEXT_PUBLIC_SUPABASE_URL/)
    expect(() => m.createOperationalBrowserClient()).toThrow(/Missing NEXT_PUBLIC_SUPABASE_URL/)
  })

  it('builds a client when env is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon')
    const m = await import('./operational')
    expect(m.createOperationalServerClient(cookies)).toBeDefined()
  })
})

describe('warehouse client factory', () => {
  it('throws a clear error when env is missing', async () => {
    const m = await import('./warehouse')
    expect(() => m.createWarehouseServerClient(cookies)).toThrow(/Missing NEXT_PUBLIC_ADMIN_SUPABASE_URL/)
    expect(() => m.createWarehouseBrowserClient()).toThrow(/Missing NEXT_PUBLIC_ADMIN_SUPABASE_URL/)
  })

  it('service client requires the service role key', async () => {
    vi.stubEnv('NEXT_PUBLIC_ADMIN_SUPABASE_URL', 'http://127.0.0.1:54322')
    const m = await import('./warehouse')
    expect(() => m.createWarehouseServiceClient()).toThrow(/ADMIN_SUPABASE_SERVICE_ROLE_KEY/)
  })

  it('service client refuses to run in a browser', async () => {
    vi.stubEnv('NEXT_PUBLIC_ADMIN_SUPABASE_URL', 'http://127.0.0.1:54322')
    vi.stubEnv('ADMIN_SUPABASE_SERVICE_ROLE_KEY', 'svc')
    vi.stubGlobal('window', {})
    const m = await import('./warehouse')
    expect(() => m.createWarehouseServiceClient()).toThrow('Service client is server-only')
  })

  it('service client builds on the server with both vars', async () => {
    vi.stubEnv('NEXT_PUBLIC_ADMIN_SUPABASE_URL', 'http://127.0.0.1:54322')
    vi.stubEnv('ADMIN_SUPABASE_SERVICE_ROLE_KEY', 'svc')
    const m = await import('./warehouse')
    expect(m.createWarehouseServiceClient()).toBeDefined()
  })
})
