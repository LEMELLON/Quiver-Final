import { db } from '@/lib/db'
import { runDiagram } from '@/lib/reviewer-diagram'

export async function POST(req: Request) {
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  // The BYOK key is read from the header only and never stored, logged, or returned.
  const result = await runDiagram({ supabase, fetch, env: process.env }, user.id, await req.json().catch(() => null), req.headers.get('x-byok-key') ?? undefined)
  return result.ok ? Response.json(result.body) : Response.json({ error: result.error }, { status: result.status })
}
