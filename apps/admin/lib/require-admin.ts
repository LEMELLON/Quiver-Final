import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createWarehouseServerClient } from '@quiver/db/warehouse'

// Defense in depth: the proxy only checks for a session; every admin page/layout re-checks admin membership.
export async function requireAdmin() {
  const supabase = createWarehouseServerClient(await cookies())
  const { data, error } = await supabase.schema('admin_ops').rpc('is_platform_admin')
  if (error || data !== true) redirect('/login?error=not_admin')
  return supabase
}
