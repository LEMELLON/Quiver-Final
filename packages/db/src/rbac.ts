export type Role = 'owner' | 'editor' | 'viewer'
export type Action = 'view' | 'edit' | 'delete' | 'manage_members'

// Mirrors RLS in operational migration 0004.
const allowed: Record<Role, readonly Action[]> = {
  viewer: ['view'],
  editor: ['view', 'edit'],
  owner: ['view', 'edit', 'delete', 'manage_members'],
}

export const can = (role: Role | null | undefined, action: Action): boolean =>
  role != null && allowed[role].includes(action)
