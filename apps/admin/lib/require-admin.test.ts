import { beforeEach, describe, expect, it, vi } from 'vitest'

let role: string | null = null
let isAdmin = true
const client = {
  auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
  schema: () => ({
    rpc: async () => ({ data: isAdmin, error: null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: role ? { role } : null }) }) }) }),
  }),
}
vi.mock('next/headers', () => ({ cookies: async () => ({}) }))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
  redirect: (u: string) => {
    throw new Error(`NEXT_REDIRECT:${u}`)
  },
}))
vi.mock('@quiver/db/warehouse', () => ({ createWarehouseServerClient: () => client }))
import { isSuperadmin, requireSuperadmin } from './require-admin'

describe('superadmin RBAC', () => {
  beforeEach(() => {
    role = null
    isAdmin = true
  })
  it('isSuperadmin only for role superadmin', async () => {
    role = 'analyst'
    expect(await isSuperadmin(client as never)).toBe(false)
    role = 'superadmin'
    expect(await isSuperadmin(client as never)).toBe(true)
  })
  it('analyst -> notFound', async () => {
    role = 'analyst'
    await expect(requireSuperadmin()).rejects.toThrow('NEXT_NOT_FOUND')
  })
  it('non-admin -> login redirect', async () => {
    isAdmin = false
    await expect(requireSuperadmin()).rejects.toThrow('NEXT_REDIRECT:/login?error=not_admin')
  })
  it('superadmin passes', async () => {
    role = 'superadmin'
    expect(await requireSuperadmin()).toBe(client)
  })
})
