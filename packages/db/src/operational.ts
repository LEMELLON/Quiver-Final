import { createBrowserClient, createServerClient } from '@supabase/ssr'
import type { Database } from './operational.types'

// Project 1 (Operational) only. Literal process.env refs so Next inlines them.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

function env() {
  if (!url || !key) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY')
  return { url, key }
}

export type CookieStore = {
  getAll(): { name: string; value: string }[]
  set(name: string, value: string, options?: Record<string, unknown>): void
}

export function createOperationalBrowserClient() {
  const e = env()
  return createBrowserClient<Database>(e.url, e.key)
}

export function createOperationalServerClient(cookieStore: CookieStore) {
  const e = env()
  return createServerClient<Database>(e.url, e.key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(list) {
        try {
          list.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Server Components cannot set cookies; the proxy refreshes the session.
        }
      },
    },
  })
}
