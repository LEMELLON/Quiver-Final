import { describe, expect, it } from 'vitest'
import { can, type Role } from './rbac'

const matrix: Record<Role, [boolean, boolean, boolean, boolean]> = {
  viewer: [true, false, false, false],
  editor: [true, true, false, false],
  owner: [true, true, true, true],
}
const actions = ['view', 'edit', 'delete', 'manage_members'] as const

describe('can', () => {
  for (const role of Object.keys(matrix) as Role[]) {
    actions.forEach((action, i) =>
      it(`${role} ${action} -> ${matrix[role][i]}`, () => {
        expect(can(role, action)).toBe(matrix[role][i])
      }),
    )
  }
  it('denies null/undefined role', () => {
    for (const a of actions) {
      expect(can(null, a)).toBe(false)
      expect(can(undefined, a)).toBe(false)
    }
  })
})
