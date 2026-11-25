import { createClient } from '@supabase/supabase-js';

async function readJson(req, maxBytes = 256 * 1024) {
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

function sanitizeSvg(raw) {
  const match = /<svg[\s\S]*<\/svg>/i.exec(String(raw || ''));
  if (!match) return null;
  return match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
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

  const { prompt = '', topic = '', model: reqModel = '', byok = null } = body || {};
  if (!String(prompt).trim() && !String(topic).trim()) {
    return res.status(400).json({ error: 'prompt or topic is required' });
  }

  const byokHeader = req.headers['x-byok-key'];
  const apiKey = (typeof byokHeader === 'string' && byokHeader.trim())
    || (typeof byok === 'string' && byok.trim())
    || process.env.AI_API_KEY
    || '';
  if (!apiKey) {
    return res.status(500).json({ error: 'AI_API_KEY is not configured and no x-byok-key was provided' });
  }

  const baseUrl = (process.env.AI_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const modelId = String(reqModel || process.env.AI_DEFAULT_MODEL || 'openrouter/free').trim();

  const systemPrompt = [
    'Generate a clean, dark-theme-friendly educational SVG diagram (viewBox="0 0 640 360").',
    'Use crisp rectangles, rounded nodes, arrows, and readable text (#e7edf5 text, #f5b942 amber accents, #8b7bf0 violet accents, #161e29 card fills, #243040 strokes).',
    'Return ONLY a JSON object: {"title":"Short Diagram Title","svg":"<svg ...>...</svg>"}.',
    'Never include <script> tags or inline event handlers.',
  ].join('\n');

  try {
    const aiRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Topic: ${topic}\nDiagram request: ${prompt}` },
        ],
      }),
    });

    const aiJson = await aiRes.json();
    if (!aiRes.ok) {
      return res.status(502).json({
        error: aiJson?.error?.message || `AI provider error (${aiRes.status})`,
      });
    }

    const raw = String(aiJson?.choices?.[0]?.message?.content || '')
      .trim()
      .replace(/^```(?:json|svg)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let title = String(topic || prompt).slice(0, 80) || 'Concept Diagram';
    let svg = null;

    try {
      const parsed = JSON.parse(raw);
      if (parsed.title) title = String(parsed.title).slice(0, 120);
      svg = sanitizeSvg(parsed.svg);
    } catch {
      svg = sanitizeSvg(raw);
    }

    if (!svg) {
      return res.status(502).json({ error: 'Model did not return a valid SVG diagram' });
    }

    return res.status(200).json({ svg, title });
  } catch (err) {
    return res.status(502).json({ error: `Diagram generation failed: ${err.message}` });
  }
}
