import { createClient } from '@supabase/supabase-js';
import { resolveAi, providerErrorMessage } from './_ai.js';

async function readJson(req, maxBytes = 64 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error('Request body too large');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function getBearerToken(req) {
  const auth = req.headers.authorization || req.headers.Authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(auth));
  return match ? match[1].trim() : null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(500).json({ error: 'Supabase configuration missing' });
  }

  const jwt = getBearerToken(req);
  if (!jwt) {
    return res.status(401).json({ error: 'Missing Authorization Bearer token' });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid JSON body' });
  }

  const { provider = '', apiKey: bodyKey = '', byok = '' } = body || {};
  const byokHeader = req.headers['x-byok-key'];
  const byokKey = typeof byokHeader === 'string' && byokHeader.trim()
    ? byokHeader.trim()
    : [byok, bodyKey].find((k) => typeof k === 'string' && k.trim())?.trim() || '';

  if (!byokKey) {
    return res.status(400).json({ error: 'API key is required to detect models' });
  }

  let ai;
  try {
    ai = resolveAi(process.env, { byokKey, provider });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  try {
    let models = [];
    if (ai.provider === 'gemini') {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(ai.apiKey)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        return res.status(502).json({ error: providerErrorMessage(ai, r.status, j) });
      }
      models = (j.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter(Boolean);
    } else {
      const r = await fetch(`${ai.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${ai.apiKey}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        return res.status(502).json({ error: providerErrorMessage(ai, r.status, j) });
      }
      models = (j.data || [])
        .map((m) => String(m.id || '').trim())
        .filter(Boolean);
    }

    const unique = Array.from(new Set(models)).sort((a, b) => a.localeCompare(b)).slice(0, 100);
    return res.status(200).json({ ok: true, models: unique });
  } catch (err) {
    return res.status(502).json({ error: `Model lookup failed: ${err.message}` });
  }
}
