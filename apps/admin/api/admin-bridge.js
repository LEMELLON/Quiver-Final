import { createClient } from '@supabase/supabase-js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BRIDGE_ACTIONS = new Set([
  'list_users',
  'delete_user',
  'list_subjects',
  'delete_subject',
  'list_quizzes',
  'delete_quiz',
]);

function resolveSyncUrl() {
  if (process.env.DW_SYNC_EDGE_URL) return process.env.DW_SYNC_EDGE_URL;
  if (process.env.ADMIN_BRIDGE_URL) {
    return process.env.ADMIN_BRIDGE_URL.replace(/\/admin-bridge\/?$/, '/embed-and-sync-dw');
  }
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return `${process.env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, '')}/functions/v1/embed-and-sync-dw`;
  }
  return '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_ADMIN_SUPABASE_URL;
  const serviceKey = process.env.ADMIN_SUPABASE_SERVICE_ROLE_KEY;
  const syncSecret = process.env.DW_SYNC_SHARED_SECRET;
  const bridgeUrl = process.env.ADMIN_BRIDGE_URL;
  const opAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.OP_SUPABASE_ANON_KEY || '';

  if (!supabaseUrl || !serviceKey || !syncSecret || !bridgeUrl) {
    return res.status(500).json({ error: 'Admin bridge environment is not configured' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Missing Bearer token' });
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: authErr } = await adminClient.auth.getUser(token);
  if (authErr || !userData?.user) {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }

  const { data: adminRow, error: roleErr } = await adminClient
    .schema('admin_ops')
    .from('admin_users')
    .select('user_id, email, role')
    .eq('user_id', userData.user.id)
    .maybeSingle();

  if (roleErr || !adminRow) {
    return res.status(403).json({ error: 'Platform admin access required' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
  }

  const { action, id } = body || {};
  if (typeof action !== 'string' || (action !== 'trigger_dw_sync' && !BRIDGE_ACTIONS.has(action))) {
    return res.status(400).json({ error: 'Unknown action' });
  }

  const isDelete = action.startsWith('delete_');
  if (isDelete) {
    if (adminRow.role !== 'superadmin') {
      return res.status(403).json({ error: 'Superadmin role required for delete actions' });
    }
    if (typeof id !== 'string' || !UUID_RE.test(id)) {
      return res.status(400).json({ error: 'id must be a valid UUID' });
    }
  }

  let targetUrl = bridgeUrl;
  let upstreamPayload = { action, ...(id ? { id } : {}) };

  if (action === 'trigger_dw_sync') {
    targetUrl = resolveSyncUrl();
    if (!targetUrl) {
      return res.status(500).json({ error: 'DW sync edge function URL is not configured' });
    }
    upstreamPayload = { action: 'sync_dw' };
  }

  try {
    const upstreamRes = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dw-sync-secret': syncSecret,
        ...(opAnonKey ? { authorization: `Bearer ${opAnonKey}` } : {}),
      },
      body: JSON.stringify(upstreamPayload),
    });

    const text = await upstreamRes.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }

    await adminClient.schema('admin_ops').from('admin_audit_logs').insert({
      admin_user_id: adminRow.user_id,
      action,
      target: id ?? null,
      metadata: {
        role: adminRow.role,
        status: upstreamRes.status,
        ok: upstreamRes.ok,
      },
    });

    return res.status(upstreamRes.status).json(parsed);
  } catch (err) {
    console.error('admin-bridge proxy error:', err);
    return res.status(502).json({ error: 'Upstream edge function request failed' });
  }
}
