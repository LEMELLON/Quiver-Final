import { cookies } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { createWarehouseServerClient } from '@quiver/db/warehouse'

// Defense in depth: the proxy only checks for a session; every admin page/layout re-checks admin membership.
export async function requireAdmin() {
  const supabase = createWarehouseServerClient(await cookies())
  const { data, error } = await supabase.schema('admin_ops').rpc('is_platform_admin')
  if (error || data !== true) redirect('/login?error=not_admin')
  return supabase
}

// RLS lets an admin read only their own admin_users row, so this is the caller's role.
export async function isSuperadmin(supabase: Awaited<ReturnType<typeof requireAdmin>>) {
  const { data: u } = await supabase.auth.getUser()
  if (!u.user) return false
  const { data } = await supabase.schema('admin_ops').from('admin_users').select('role').eq('user_id', u.user.id).maybeSingle()
  return data?.role === 'superadmin'
}

// Call at the top of the /manage page AND of every destructive server action.
export async function requireSuperadmin() {
  const supabase = await requireAdmin()
  if (!(await isSuperadmin(supabase))) notFound()
  return supabase
}
