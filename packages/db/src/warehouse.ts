import { createBrowserClient, createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import type { Database } from './warehouse.types'
import type { CookieStore } from './operational'

// Project 2 (Warehouse/Admin) only. Literal process.env refs so Next inlines them.
const url = process.env.NEXT_PUBLIC_ADMIN_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_ADMIN_SUPABASE_ANON_KEY

function env() {
  if (!url || !key) throw new Error('Missing NEXT_PUBLIC_ADMIN_SUPABASE_URL / NEXT_PUBLIC_ADMIN_SUPABASE_ANON_KEY')
  return { url, key }
}

export function createWarehouseBrowserClient() {
  const e = env()
  return createBrowserClient<Database>(e.url, e.key)
}

export function createWarehouseServerClient(cookieStore: CookieStore) {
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

export function createWarehouseServiceClient() {
  if (typeof window !== 'undefined') throw new Error('Service client is server-only')
  const serviceKey = process.env.ADMIN_SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) throw new Error('Missing NEXT_PUBLIC_ADMIN_SUPABASE_URL / ADMIN_SUPABASE_SERVICE_ROLE_KEY')
  return createClient<Database>(url, serviceKey, { auth: { persistSession: false } })
}
