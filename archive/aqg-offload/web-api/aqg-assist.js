import { createClient } from '@supabase/supabase-js';
import { resolveAi, providerErrorMessage } from './_ai.js';

const VALID_ACTIONS = new Set(['distractors', 'rewrite', 'explain', 'from_snippet', 'variant']);
const VALID_TYPES = new Set(['mcq', 'true_false', 'checkbox', 'sentence', 'situational', 'rephrased']);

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
    .replace(/^<think>[\s\S]*?<\/think>\s*/i, '')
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
    variantType = 'mcq',
    questionText = '',
    currentStem = '',
    answer = '',
    snippet = '',
    sourceSnippet = '',
    questionSnippet = '',
    answerSnippet = '',
    targetTerm = '',
    stemStyle = 'interrogative',
    provider = '',
    model: reqModel = '',
    byok = null,
    apiKey: bodyKey = null,
  } = body || {};

  if (!VALID_ACTIONS.has(action)) {
    return res.status(400).json({
      error: 'Invalid action. Expected one of: distractors, rewrite, explain, from_snippet, variant',
    });
  }

  const byokHeader = req.headers['x-byok-key'];
  const byokKey = typeof byokHeader === 'string' && byokHeader.trim()
    ? byokHeader.trim()
    : [byok, bodyKey].find((k) => typeof k === 'string' && k.trim())?.trim() || '';

  let ai;
  try {
    ai = resolveAi(process.env, { byokKey, provider, model: reqModel });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const { apiKey, baseUrl, modelId } = ai;
  if (!apiKey) {
    return res.status(500).json({ error: 'AI_API_KEY is not configured and no x-byok-key was provided' });
  }

  const qStem = questionText || currentStem;
  const ctxSnippet = snippet || sourceSnippet || questionSnippet;
  const ansText = answer || answerSnippet || targetTerm;
  const vType = VALID_TYPES.has(variantType) ? variantType : 'mcq';

  let prompt = '';
  if (action === 'distractors') {
    prompt = `Generate 3 plausible but clearly incorrect multiple-choice distractors for this question and answer. Return ONLY a JSON array of 3 strings.\nQuestion: ${qStem}\nCorrect Answer: ${ansText}\nContext: ${ctxSnippet}`;
  } else if (action === 'rewrite') {
    prompt = `Rewrite this question stem in "${stemStyle}" style while preserving its exact meaning and answer. Return ONLY a JSON object: {"question_text": "..."}.\nOriginal: ${qStem}\nAnswer: ${ansText}\nContext: ${ctxSnippet}`;
  } else if (action === 'explain') {
    prompt = `Write a concise 2-3 sentence explanation of why the answer is correct, grounded in the snippet. Return ONLY a JSON object: {"explanation": "..."}.\nQuestion: ${qStem}\nCorrect Answer: ${ansText}\nSource Snippet: ${ctxSnippet}`;
  } else if (action === 'from_snippet') {
    if (!String(ctxSnippet || '').trim()) {
      return res.status(400).json({ error: 'snippet is required for from_snippet' });
    }
    prompt = [
      `Create 1 grounded quiz question of variant_type "${vType}" strictly from the Source Snippet below.`,
      'Return ONLY a JSON object with this schema:',
      '{',
      '  "target_term": "concise concept",',
      '  "source_snippet": "exact verbatim passage",',
      '  "question_snippet": "exact phrase/sentence inside source_snippet",',
      '  "answer_snippet": "exact answer phrase inside source_snippet",',
      '  "tier": 1,',
      `  "variant_type": "${vType}",`,
      '  "question_text": "...",',
      '  "choices": ["A","B","C","D"],',
      '  "correct_answer_index": 0,',
      '  "correct_answer_indices": null,',
      '  "expected_text_answers": null',
      '}',
      'For true_false: choices=["True","False"], correct_answer_index=0 or 1.',
      'For checkbox: choices=4 items, correct_answer_indices=[0,1], correct_answer_index=null.',
      'For sentence: choices=[], expected_text_answers=["exact answer"], correct_answer_index=null.',
      `Source Snippet:\n"""\n${ctxSnippet}\n"""`,
    ].join('\n');
  } else if (action === 'variant') {
    const targetDesc = vType === 'rephrased'
      ? 'a rephrased multiple-choice question testing the exact same concept with a fresh stem and choices'
      : `a "${vType}" question`;
    prompt = [
      `Transform the grounded concept below into ${targetDesc}.`,
      'Return ONLY a JSON object:',
      `{"variant_type":"${vType === 'rephrased' ? 'mcq' : vType}","question_text":"...","choices":["A","B","C","D"],"correct_answer_index":0,"correct_answer_indices":null,"expected_text_answers":null}`,
      'For true_false: choices=["True","False"], correct_answer_index=0 or 1.',
      'For checkbox: choices=4 items, correct_answer_indices=[0,1], correct_answer_index=null.',
      'For sentence: choices=[], expected_text_answers=["answer"], correct_answer_index=null.',
      `Target Term: ${targetTerm}`,
      `Original Stem: ${qStem}`,
      `Source Snippet: ${sourceSnippet}`,
      `Question Snippet: ${questionSnippet}`,
      `Answer Snippet: ${answerSnippet}`,
    ].join('\n');
  }

  try {
    const aiRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(baseUrl.includes('openrouter.ai') ? {
          'HTTP-Referer': 'https://quiver-web-five.vercel.app',
          'X-Title': 'Quiver Studio',
        } : {}),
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
        error: providerErrorMessage(ai, aiRes.status, aiJson),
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
