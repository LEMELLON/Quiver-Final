import { createWarehouseServiceClient } from '@quiver/db/warehouse'
import { ingest } from '@/lib/ingest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Only write path into Project 2; the proxy exempts /api/*, so auth is the shared secret inside ingest().
export function POST(req: Request) {
  return ingest(req, { supabase: createWarehouseServiceClient(), secret: process.env.DW_SYNC_SHARED_SECRET })
}
