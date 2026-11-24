import 'server-only'

// Only path from apps/admin to Project 1: the admin-bridge Edge Function, authenticated by the shared secret.
export async function bridge<T = unknown>(action: string, id?: string): Promise<T> {
  const url = process.env.ADMIN_BRIDGE_URL
  const secret = process.env.DW_SYNC_SHARED_SECRET
  if (!url || !secret) throw new Error('ADMIN_BRIDGE_URL / DW_SYNC_SHARED_SECRET not set')
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-dw-sync-secret': secret },
    body: JSON.stringify({ action, id }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  const body = (await res.json().catch(() => ({}))) as { data?: T; error?: string }
  if (!res.ok || body.error) throw new Error(body.error ?? `bridge ${action} failed (${res.status})`)
  return body.data as T
}
