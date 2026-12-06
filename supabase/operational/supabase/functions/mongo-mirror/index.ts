// Ready-to-deploy Supabase Edge Function: Non-blocking MongoDB Atlas M0 Mirror
// Mirrors audit_logs and AQG telemetry documents idempotently (_id = source UUID)
// with a 180-day TTL (expire_at).

import { MongoClient } from 'npm:mongodb@6';

const MONGODB_URI = Deno.env.get('MONGODB_URI') ?? '';
const MIRROR_SECRET = Deno.env.get('MIRROR_SECRET') ?? '';
const DB_NAME = Deno.env.get('MONGODB_DB') ?? 'quiver';
const COLLECTION_NAME = Deno.env.get('MONGODB_COLLECTION') ?? 'activity_log';

let cachedClient: MongoClient | null = null;

async function getClient(): Promise<MongoClient> {
  if (!MONGODB_URI) {
    throw new Error('MONGODB_URI secret is not configured');
  }
  if (!cachedClient) {
    cachedClient = new MongoClient(MONGODB_URI, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    await cachedClient.connect();
  }
  return cachedClient;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const providedSecret = req.headers.get('x-mirror-secret') ?? '';
  if (!MIRROR_SECRET || providedSecret !== MIRROR_SECRET) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await req.json();
    const docId = String(body.id || crypto.randomUUID());
    const now = new Date();
    const expireAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000);

    const document = {
      _id: docId,
      kind: String(body.kind || 'audit_event'),
      action: body.action ?? null,
      entity: body.entity ?? null,
      entity_id: body.entity_id ?? null,
      actor_id: body.actor_id ?? null,
      payload: body.payload ?? null,
      before_data: body.before_data ?? null,
      after_data: body.after_data ?? null,
      created_at: body.created_at ? new Date(body.created_at) : now,
      mirrored_at: now,
      expire_at: expireAt,
    };

    const client = await getClient();
    const col = client.db(DB_NAME).collection(COLLECTION_NAME);

    try {
      await col.insertOne(document as never);
      return new Response(JSON.stringify({ status: 'mirrored', _id: docId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    } catch (err: unknown) {
      const code = (err as { code?: number })?.code;
      if (code === 11000) {
        return new Response(JSON.stringify({ status: 'duplicate', _id: docId }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw err;
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Mirror failed';
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
