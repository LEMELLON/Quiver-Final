import { db } from '@/lib/db'
import { parseAqgInput, runAqg } from '@/lib/aqg'

export async function POST(req: Request) {
  const supabase = await db()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const input = parseAqgInput(await req.json().catch(() => null))
  if (!input) return Response.json({ error: 'Invalid request' }, { status: 400 })

  // The BYOK key is read from the header only and never stored, logged, or returned.
  const result = await runAqg({ supabase, fetch, env: process.env }, user.id, input, req.headers.get('x-byok-key') ?? undefined)
  return result.ok ? Response.json(result.body) : Response.json({ error: result.error }, { status: result.status })
}
