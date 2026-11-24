import type { createWarehouseServerClient } from '@quiver/db/warehouse'

type Client = ReturnType<typeof createWarehouseServerClient>

// Awaited (Vercel may freeze un-awaited work) but non-throwing: a failed audit insert must never break the page.
export async function audit(supabase: Client, action: 'view_dashboard' | 'view_aqg_inspector', target: string) {
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user) return
    const { error } = await supabase
      .schema('admin_ops')
      .from('admin_audit_logs')
      .insert({ admin_user_id: data.user.id, action, target: target.slice(0, 200) })
    if (error) console.error('audit insert failed', error.message)
  } catch (e) {
    console.error('audit insert failed', e)
  }
}
