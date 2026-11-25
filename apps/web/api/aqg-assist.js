import { createClient } from '@supabase/supabase-js';

const VALID_ACTIONS = new Set(['distractors', 'rewrite', 'explain', 'from_snippet']);

async function readJson(req, maxBytes = 512 * 1024) {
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

function stripCodeFences(str) {
  return String(str || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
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

  const {
    action,
    questionText = '',
    answer = '',
    snippet = '',
    stemStyle = 'interrogative',
    model: reqModel = '',
    byok = null,
  } = body || {};

  if (!VALID_ACTIONS.has(action)) {
    return res.status(400).json({
      error: 'Invalid action. Expected one of: distractors, rewrite, explain, from_snippet',
    });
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

  let prompt = '';
  if (action === 'distractors') {
    prompt = `Generate 3 plausible but clearly incorrect multiple-choice distractors for this question and answer. Return ONLY a JSON array of 3 strings.\nQuestion: ${questionText}\nCorrect Answer: ${answer}\nContext: ${snippet}`;
  } else if (action === 'rewrite') {
    prompt = `Rewrite this question stem in "${stemStyle}" style while preserving its exact meaning and answer. Return ONLY a JSON object: {"question_text": "..."}.\nOriginal: ${questionText}\nAnswer: ${answer}`;
  } else if (action === 'explain') {
    prompt = `Write a concise 2-3 sentence explanation of why the answer is correct, grounded in the snippet. Return ONLY a JSON object: {"explanation": "..."}.\nQuestion: ${questionText}\nCorrect Answer: ${answer}\nSource Snippet: ${snippet}`;
  } else if (action === 'from_snippet') {
    prompt = `Create 1 grounded multiple-choice question from this source snippet. Return ONLY a JSON object: {"target_term":"...","question_snippet":"...","answer_snippet":"...","question_text":"...","choices":["...","...","...","..."],"correct_answer_index":0}.\nSource Snippet: ${snippet}`;
  }

  try {
    const aiRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelId,
        temperature: 0.35,
        messages: [
          { role: 'system', content: 'You are a concise educational assessment assistant. Return valid JSON only.' },
          { role: 'user', content: prompt },
        ],
      }),
    });

    const aiJson = await aiRes.json();
    if (!aiRes.ok) {
      return res.status(502).json({
        error: aiJson?.error?.message || `AI provider error (${aiRes.status})`,
      });
    }

    const content = stripCodeFences(aiJson?.choices?.[0]?.message?.content || '');
    let result;
    try {
      result = JSON.parse(content);
    } catch {
      result = { text: content };
    }

    return res.status(200).json({ ok: true, result });
  } catch (err) {
    return res.status(502).json({ error: `AI request failed: ${err.message}` });
  }
}
