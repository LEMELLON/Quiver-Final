import type { createWarehouseServerClient } from '@quiver/db/warehouse'

type Client = ReturnType<typeof createWarehouseServerClient>

// Awaited (Vercel may freeze un-awaited work) but non-throwing: a failed audit insert must never break the page.
type AuditAction =
  | 'view_dashboard'
  | 'view_aqg_inspector'
  | 'delete_operational_user'
  | 'delete_operational_subject'
  | 'delete_operational_quiz'
  | 'purge_dw_table'
  | 'purge_dw_user'

async function insert(supabase: Client, action: AuditAction, target: string, metadata: Record<string, string>) {
  const { data } = await supabase.auth.getUser()
  if (!data.user) throw new Error('audit: no user')
  const { error } = await supabase
    .schema('admin_ops')
    .from('admin_audit_logs')
    .insert({ admin_user_id: data.user.id, action, target: target.slice(0, 200), metadata })
  if (error) throw new Error(error.message)
}

export async function audit(supabase: Client, action: AuditAction, target: string) {
  try {
    await insert(supabase, action, target, {})
  } catch (e) {
    console.error('audit insert failed', e)
  }
}

// Strict: destructive actions call this BEFORE deleting and abort if it throws.
export const auditOrThrow = insert
