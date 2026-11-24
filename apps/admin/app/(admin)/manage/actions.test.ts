import { beforeEach, describe, expect, it, vi } from 'vitest'

const { bridge, auditOrThrow, del, sb, state } = vi.hoisted(() => ({
  bridge: vi.fn(async () => undefined),
  auditOrThrow: vi.fn(async () => undefined),
  del: vi.fn(),
  sb: { id: 'sb' },
  state: { allowed: false },
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/bridge', () => ({ bridge }))
vi.mock('@/lib/audit', () => ({ auditOrThrow }))
vi.mock('@quiver/db/warehouse', () => ({ createWarehouseServiceClient: () => ({ schema: () => ({ from: del }) }) }))
vi.mock('@/lib/require-admin', () => ({
  requireSuperadmin: async () => {
    if (!state.allowed) throw new Error('NEXT_NOT_FOUND')
    return sb
  },
}))
import { deleteQuiz, deleteUser, purgeTable } from './actions'

const fd = (id: string) => {
  const f = new FormData()
  f.set('id', id)
  return f
}

describe('manage actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.allowed = false
  })
  it('non-superadmin: no bridge, delete or audit', async () => {
    for (const fn of [deleteUser, deleteQuiz, purgeTable]) await expect(fn(fd('x'))).rejects.toThrow('NEXT_NOT_FOUND')
    expect(bridge).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
    expect(auditOrThrow).not.toHaveBeenCalled()
  })
  it('superadmin: bridge called with action/id and audit logged', async () => {
    state.allowed = true
    await deleteUser(fd('abc'))
    expect(bridge).toHaveBeenCalledWith('delete_user', 'abc')
    expect(auditOrThrow).toHaveBeenCalledWith(sb, 'delete_operational_user', 'abc', { label: '' })
    await deleteQuiz(fd('q1'))
    expect(bridge).toHaveBeenLastCalledWith('delete_quiz', 'q1')
  })
  it('strict audit failure: no bridge call and no warehouse delete', async () => {
    state.allowed = true
    auditOrThrow.mockRejectedValue(new Error('audit down'))
    await expect(deleteUser(fd('abc'))).rejects.toThrow('audit down')
    await expect(purgeTable(fd('fact_feature_events'))).rejects.toThrow('audit down')
    expect(bridge).not.toHaveBeenCalled()
    expect(del).not.toHaveBeenCalled()
  })
  it('purgeTable rejects prototype keys', async () => {
    state.allowed = true
    await expect(purgeTable(fd('toString'))).rejects.toThrow('unknown table')
  })
})
