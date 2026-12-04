import { createClient } from '@supabase/supabase-js';
import { resolveAi, providerErrorMessage } from './_ai.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_VARIANT_TYPES = new Set(['mcq', 'true_false', 'checkbox', 'sentence', 'situational']);
const VALID_STEM_STYLES = new Set(['blank', 'predicate', 'interrogative', 'declarative', 'scenario', 'custom']);

async function readJson(req, maxBytes = 1024 * 1024) {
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

function normalizeWs(str) {
  return String(str || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function extractJsonArray(rawText) {
  let text = String(rawText || '').trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model response did not contain a JSON array');
  }
  const parsed = JSON.parse(text.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error('Expected JSON array of questions');
  return parsed;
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
  const user = userData.user;

  let body;
  try {
    body = await readJson(req);
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Invalid JSON body' });
  }

  const {
    quizId,
    sourceId,
    sectionId = null,
    mode = 'rag',
    pageStart = null,
    pageEnd = null,
    questionType = '',
    topic: reqTopic = '',
    query = '',
    count = 5,
    byok = null,
    apiKey: bodyKey = null,
    provider = '',
    model: reqModel = '',
  } = body || {};
  const topic = reqTopic || query;

  if (!UUID_RE.test(String(quizId || '')) || !UUID_RE.test(String(sourceId || ''))) {
    return res.status(400).json({ error: 'Valid quizId and sourceId UUIDs are required' });
  }
  if (sectionId && !UUID_RE.test(String(sectionId))) {
    return res.status(400).json({ error: 'Invalid sectionId UUID' });
  }
  if (!['rag', 'whole_source', 'page_range'].includes(mode)) {
    return res.status(400).json({ error: 'Invalid mode. Expected rag, whole_source, or page_range' });
  }

  const maxCount = mode === 'whole_source' ? 25 : 15;
  const targetCount = Math.min(Math.max(Math.trunc(Number(count) || 5), 1), maxCount);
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

  // Verify quiz access & subject membership (owner/editor)
  const { data: quiz, error: quizErr } = await supabase
    .from('quizzes')
    .select('id, subject_id, title')
    .eq('id', quizId)
    .single();
  if (quizErr || !quiz) {
    return res.status(404).json({ error: 'Quiz not found or inaccessible' });
  }

  const { data: member, error: memErr } = await supabase
    .from('subject_members')
    .select('role')
    .eq('subject_id', quiz.subject_id)
    .eq('user_id', user.id)
    .maybeSingle();
  if (memErr || !member || !['owner', 'editor'].includes(member.role)) {
    return res.status(403).json({ error: 'Owner or editor role required for this subject' });
  }

  // Hourly quota check (< 20 runs/hr unless BYOK)
  if (!byokKey) {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: recentCount, error: quotaErr } = await supabase
      .from('aqg_runs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .gte('created_at', oneHourAgo);
    if (quotaErr) {
      return res.status(500).json({ error: 'Failed to check hourly quota' });
    }
    if ((recentCount || 0) >= 20) {
      return res.status(429).json({
        error: 'Hourly AQG limit (20 runs/hour) reached. Provide an x-byok-key to continue.',
      });
    }
  }

  // Retrieve relevant chunks via hybrid RAG when mode === 'rag', or direct pages for page_range / whole_source
  const queryText = String(topic || quiz.title || 'key concepts and definitions').slice(0, 500);
  let retrievedChunks = [];
  if (mode === 'rag') {
    try {
      const { data: embData, error: embErr } = await supabase.functions.invoke('embed-and-sync-dw', {
        body: { action: 'embed_query', text: queryText },
      });
      if (!embErr && embData?.ok && Array.isArray(embData.embedding)) {
        const { data: matched, error: matchErr } = await supabase.rpc('match_source_chunks', {
          p_source_id: sourceId,
          p_query_embedding: embData.embedding,
          p_query_text: queryText,
          p_match_count: 8,
        });
        if (!matchErr && Array.isArray(matched) && matched.length > 0) {
          retrievedChunks = matched;
        }
      }
    } catch {
      // Fall back to source_pages below
    }
  }

  const { data: allPages, error: pagesErr } = await supabase
    .from('source_pages')
    .select('page_no, extracted_text')
    .eq('source_id', sourceId)
    .order('page_no', { ascending: true });
  if (pagesErr || !allPages?.length) {
    return res.status(400).json({ error: 'Source has no extracted pages to generate from' });
  }

  let contextBlocks = [];
  if (mode === 'page_range') {
    const startP = Math.max(1, Math.trunc(Number(pageStart) || 1));
    const endP = Math.max(startP, Math.trunc(Number(pageEnd) || startP));
    const scoped = allPages.filter((p) => Number(p.page_no) >= startP && Number(p.page_no) <= endP);
    if (!scoped.length) {
      return res.status(400).json({ error: `No extracted pages found in range p.${startP}–p.${endP}` });
    }
    const perPageLimit = Math.max(800, Math.floor(16000 / scoped.length));
    contextBlocks = scoped.map((p) => `[Page ${p.page_no}]\n${String(p.extracted_text || '').slice(0, perPageLimit)}`);
  } else if (mode === 'whole_source') {
    const maxSamplePages = 12;
    const step = allPages.length <= maxSamplePages ? 1 : allPages.length / maxSamplePages;
    const sampled = [];
    for (let i = 0; i < Math.min(allPages.length, maxSamplePages); i++) {
      sampled.push(allPages[Math.min(allPages.length - 1, Math.floor(i * step))]);
    }
    const perPageLimit = Math.max(900, Math.floor(18000 / sampled.length));
    contextBlocks = sampled.map((p) => `[Page ${p.page_no}]\n${String(p.extracted_text || '').slice(0, perPageLimit)}`);
  } else {
    contextBlocks = retrievedChunks.length
      ? retrievedChunks.map((c) => `[Page ${c.page_no}]\n${c.content}`)
      : allPages.slice(0, 3).map((p) => `[Page ${p.page_no}]\n${p.extracted_text.slice(0, 2200)}`);
  }

  const maxContextChars = mode === 'whole_source' ? 18000 : 14000;
  const contextText = contextBlocks.join('\n\n---\n\n').slice(0, maxContextChars);
  const { apiKey, baseUrl, modelId } = ai;
  if (!apiKey) {
    return res.status(500).json({ error: 'AI_API_KEY is not configured and no x-byok-key was provided' });
  }

  const systemPrompt = [
    'You are an expert educational assessment designer creating grounded quiz questions.',
    'Return ONLY a valid JSON array (no markdown, no prose) of exactly ' + targetCount + ' question objects.',
    'Every question MUST be strictly grounded in the provided [Page N] excerpts.',
    'Schema for each item:',
    '{',
    '  "target_term": "concise concept name",',
    '  "source_snippet": "exact verbatim quote from the source text (1-3 sentences)",',
    '  "question_snippet": "exact phrase/clause from source_snippet that the question asks about",',
    '  "answer_snippet": "exact phrase from source_snippet that answers the question",',
    '  "source_page": 1,',
    '  "tier": 1,',
    '  "variant_type": "mcq",',
    '  "stem_style": "interrogative",',
    '  "question_text": "clear question stem",',
    '  "choices": ["Option A", "Option B", "Option C", "Option D"],',
    '  "correct_answer_index": 0,',
    '  "nlp_variables": {',
    '    "subject_phrase": "...",',
    '    "verb_predicate": "...",',
    '    "object_complement": "...",',
    '    "modifiers": ["..."],',
    '    "discourse_relation": "definition|causal|contrast|process|example",',
    '    "entity_type": "concept|person|formula|event|system",',
    '    "salience_score": 0.85',
    '  }',
    '}',
    'Allowed tier: 1 (essential core concept), 2 (supporting detail), 3 (minor/edge detail).',
    'Allowed variant_type: "mcq", "true_false", "checkbox", "sentence", "situational".',
    'Allowed stem_style: "blank", "predicate", "interrogative", "declarative", "scenario", "custom".',
  ].join('\n');

  const typeHint = VALID_VARIANT_TYPES.has(questionType)
    ? `\nPreferred variant_type: "${questionType}" (use this type unless unsuitable).`
    : '';
  const modeHint = mode === 'whole_source'
    ? '\nCoverage: Distribute questions across all provided pages of the source and classify each with tier 1 (Essential), 2 (Detail), or 3 (Minor).'
    : mode === 'page_range'
      ? '\nCoverage: Focus strictly on the provided page range.'
      : '';
  const userPrompt = `Topic focus: ${topic || 'General coverage'}${typeHint}${modeHint}\n\nSource Excerpts:\n${contextText}`;

  const startedAt = Date.now();
  let rawAiContent = '';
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
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    const aiJson = await aiRes.json();
    if (!aiRes.ok) {
      return res.status(502).json({
        error: providerErrorMessage(ai, aiRes.status, aiJson),
      });
    }
    rawAiContent = aiJson?.choices?.[0]?.message?.content || '';
  } catch (err) {
    return res.status(502).json({ error: `AI request failed: ${err.message}` });
  }

  let items;
  try {
    items = extractJsonArray(rawAiContent);
  } catch (err) {
    return res.status(502).json({ error: `Failed to parse AI output: ${err.message}` });
  }

  const latencyMs = Date.now() - startedAt;
  const pageTextMap = new Map(allPages.map((p) => [Number(p.page_no), normalizeWs(p.extracted_text)]));
  const fullNormalizedText = normalizeWs(allPages.map((p) => p.extracted_text).join(' '));

  let verifiedCount = 0;
  let unverifiedCount = 0;

  const { data: runRow, error: runErr } = await supabase
    .from('aqg_runs')
    .insert({
      quiz_id: quizId,
      user_id: user.id,
      generation_version: 'v2-rag',
      provider: String(ai.provider).slice(0, 40),
      model_id: modelId.slice(0, 120),
      prompt_template_version: 'aqg-grounded-1',
      retrieved_chunk_ids: retrievedChunks.map((c) => c.id).filter(Boolean),
      raw_context_excerpt: contextText.slice(0, 1500),
      generated_count: items.length,
      verified_count: 0,
      latency_ms: latencyMs,
      status: 'ok',
    })
    .select('id')
    .single();

  if (runErr || !runRow) {
    return res.status(500).json({ error: runErr?.message || 'Failed to record AQG run' });
  }

  const { data: existingMax } = await supabase
    .from('questions')
    .select('sort_order')
    .eq('quiz_id', quizId)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  let nextSortOrder = (existingMax?.sort_order ?? -1) + 1;

  const questionIds = [];
  for (const item of items) {
    const sourcePage = Math.max(1, Math.trunc(Number(item.source_page) || 1));
    const sourceSnippet = String(item.source_snippet || '').trim();
    const answerSnippet = String(item.answer_snippet || '').trim();
    const questionSnippet = String(item.question_snippet || '').trim();
    const targetTerm = String(item.target_term || '').trim();

    const pageNorm = pageTextMap.get(sourcePage) || fullNormalizedText;
    const srcNorm = normalizeWs(sourceSnippet);
    const ansNorm = normalizeWs(answerSnippet);
    const isVerified = Boolean(
      srcNorm.length >= 12 &&
      (pageNorm.includes(srcNorm) || fullNormalizedText.includes(srcNorm)) &&
      (!ansNorm || pageNorm.includes(ansNorm) || fullNormalizedText.includes(ansNorm))
    );

    if (isVerified) verifiedCount++;
    else unverifiedCount++;

    const tier = [1, 2, 3].includes(Number(item.tier)) ? Number(item.tier) : 1;
    const variantType = VALID_VARIANT_TYPES.has(item.variant_type) ? item.variant_type : 'mcq';
    const stemStyle = VALID_STEM_STYLES.has(item.stem_style) ? item.stem_style : 'interrogative';
    const questionText = String(item.question_text || '').trim();
    if (!questionText) continue;

    const choices = Array.isArray(item.choices)
      ? item.choices.map((c) => String(c)).slice(0, 10)
      : [];
    const correctIdx = Number.isInteger(Number(item.correct_answer_index))
      ? Math.min(Math.max(Number(item.correct_answer_index), 0), Math.max(choices.length - 1, 0))
      : 0;

    const { data: qRow, error: qErr } = await supabase
      .from('questions')
      .insert({
        quiz_id: quizId,
        section_id: sectionId || null,
        source_id: sourceId,
        sort_order: nextSortOrder++,
        source_page: sourcePage,
        target_term: targetTerm.slice(0, 500),
        source_snippet: sourceSnippet.slice(0, 2000),
        question_snippet: questionSnippet.slice(0, 2000),
        answer_snippet: answerSnippet.slice(0, 2000),
        tier,
        verification_status: isVerified ? 'verified' : 'unverified',
        verify_tier: isVerified ? 1 : 4,
      })
      .select('id')
      .single();

    if (qErr || !qRow) continue;
    questionIds.push(qRow.id);

    const { data: vRow } = await supabase
      .from('question_variants')
      .insert({
        question_id: qRow.id,
        variant_type: variantType,
        stem_style: stemStyle,
        question_text: questionText.slice(0, 2000),
        choices,
        is_default: true,
        sort_order: 0,
      })
      .select('id')
      .single();

    if (vRow) {
      await supabase.rpc('upsert_variant_answer_key', {
        p_variant_id: vRow.id,
        p_correct_answer_index: ['mcq', 'true_false', 'situational'].includes(variantType) ? correctIdx : null,
        p_correct_answer_indices: variantType === 'checkbox' ? [correctIdx] : null,
        p_expected_text_answers: variantType === 'sentence' && answerSnippet ? [answerSnippet] : null,
        p_grading_rubric: null,
      });
    }

    const nlp = item.nlp_variables && typeof item.nlp_variables === 'object' ? item.nlp_variables : {};
    const salience = Number(nlp.salience_score);
    await supabase.from('question_nlp_variables').insert({
      question_id: qRow.id,
      aqg_run_id: runRow.id,
      generated_stem: questionText.slice(0, 2000),
      subject_phrase: nlp.subject_phrase ? String(nlp.subject_phrase).slice(0, 500) : null,
      verb_predicate: nlp.verb_predicate ? String(nlp.verb_predicate).slice(0, 500) : null,
      object_complement: nlp.object_complement ? String(nlp.object_complement).slice(0, 500) : null,
      modifiers: Array.isArray(nlp.modifiers) ? nlp.modifiers : [],
      discourse_relation: nlp.discourse_relation ? String(nlp.discourse_relation).slice(0, 120) : null,
      entity_type: nlp.entity_type ? String(nlp.entity_type).slice(0, 120) : null,
      salience_score: Number.isFinite(salience) ? Math.min(Math.max(salience, 0), 1) : null,
    });
  }

  await supabase
    .from('aqg_runs')
    .update({ generated_count: questionIds.length, verified_count: verifiedCount })
    .eq('id', runRow.id);

  return res.status(200).json({
    runId: runRow.id,
    questionIds,
    verified: verifiedCount,
    unverified: unverifiedCount,
  });
}
