// Client-side Qwen WebGPU quiz generation & assist helpers with NL-indicator Stage 1 + strict validation.
import { qwenGenerate, computePageBudgetChars, planPageChunks } from './qwen-local.js';
import { deriveBlankStem, deriveTargetTerm, fuzzyIncludes } from './maker-utils.js';
import { extractNlCandidates } from './nl-aqg.js';

const VALID_TYPES = new Set(['mcq', 'true_false', 'checkbox', 'sentence', 'situational']);

export function cleanChoicePrefix(str) {
  return String(str ?? '')
    .replace(/^\s*[A-Da-d][.)]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseJsonSafe(raw) {
  let text = String(raw || '')
    .trim()
    .replace(/^<think>[\s\S]*?<\/think>\s*/i, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!text) throw new Error('Qwen returned an empty response.');

  const tryParse = (s) => JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));

  try {
    return tryParse(text);
  } catch {
    const objStart = text.indexOf('{');
    const arrStart = text.indexOf('[');
    const slice = arrStart !== -1 && (objStart === -1 || arrStart < objStart)
      ? text.slice(arrStart)
      : objStart !== -1
        ? text.slice(objStart)
        : text;

    try {
      return tryParse(slice);
    } catch {
      // Recover truncated {"questions":[ {...}, {...}  cut mid-object
      const qMatch = /"questions"\s*:\s*\[/i.exec(slice);
      if (qMatch) {
        const body = slice.slice(qMatch.index + qMatch[0].length);
        const items = [];
        let depth = 0;
        let inStr = false;
        let escNext = false;
        let itemStart = -1;
        for (let i = 0; i < body.length; i++) {
          const ch = body[i];
          if (escNext) { escNext = false; continue; }
          if (ch === '\\' && inStr) { escNext = true; continue; }
          if (ch === '"') { inStr = !inStr; continue; }
          if (inStr) continue;
          if (ch === '{') {
            if (depth === 0) itemStart = i;
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
            if (depth === 0 && itemStart !== -1) {
              try {
                items.push(tryParse(body.slice(itemStart, i + 1)));
              } catch { /* skip malformed item */ }
              itemStart = -1;
            }
          }
        }
        if (items.length) return { questions: items };
      }
      throw new Error('Qwen did not return valid JSON.');
    }
  }
}

function parseStrictIntIndex(val, len) {
  if (typeof val === 'number') {
    return Number.isInteger(val) && val >= 0 && val < len ? val : null;
  }
  return null;
}

function matchChoiceByAnswerSnippet(choices, answerSnippet) {
  const ans = deriveTargetTerm(answerSnippet).toLowerCase();
  if (!ans || ans.length < 2) return null;
  const exact = choices.findIndex((c) => c.toLowerCase() === ans);
  if (exact !== -1) return exact;
  const contains = choices.findIndex((c) => fuzzyIncludes(c, ans) || fuzzyIncludes(ans, c));
  return contains !== -1 ? contains : null;
}

/**
 * Strictly validates and normalizes one AI-generated question item.
 * Never fabricates placeholder choices or clamps out-of-range keys; returns null if invalid.
 */
export function validateAndNormalizeItem(item, { fallbackPage = 1, expectedType = null, pageText = '' } = {}) {
  if (!item || typeof item !== 'object') return null;

  const rawType = VALID_TYPES.has(item.variant_type) ? item.variant_type : (expectedType || 'mcq');
  if (expectedType && VALID_TYPES.has(expectedType) && rawType !== expectedType) {
    return null;
  }
  const vType = rawType;

  let questionText = String(item.question_text || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  const sourceSnippet = String(item.source_snippet || '').trim().slice(0, 2000);
  const questionSnippet = String(item.question_snippet || '').trim().slice(0, 2000);
  const answerSnippet = String(item.answer_snippet || '').trim().slice(0, 2000);
  const targetTerm = String(item.target_term || deriveTargetTerm(answerSnippet) || '').trim().slice(0, 500);
  const sourcePage = Math.max(1, Math.trunc(Number(item.source_page) || fallbackPage));
  const tier = [1, 2, 3].includes(Number(item.tier)) ? Number(item.tier) : 1;

  if (vType === 'true_false') {
    if (!questionText || /\bwhich of the following\b/i.test(questionText)) return null;
    let idx = parseStrictIntIndex(item.correct_answer_index, 2);
    if (idx === null) {
      const rawAns = String(item.correct_answer ?? item.answer ?? item.answer_snippet ?? '').trim().toLowerCase();
      if (item.correct_answer === true || rawAns === 'true' || rawAns === 't') idx = 0;
      else if (item.correct_answer === false || rawAns === 'false' || rawAns === 'f') idx = 1;
    }
    if (idx === null) return null;
    return {
      source_page: sourcePage,
      target_term: targetTerm,
      source_snippet: sourceSnippet,
      question_snippet: questionSnippet,
      answer_snippet: answerSnippet,
      tier,
      variant_type: 'true_false',
      question_text: questionText,
      choices: ['True', 'False'],
      correct_answer_index: idx,
      correct_answer_indices: null,
      expected_text_answers: null,
    };
  }

  if (vType === 'sentence') {
    const ans = deriveTargetTerm(answerSnippet || (Array.isArray(item.expected_text_answers) ? item.expected_text_answers[0] : ''));
    if (!ans) return null;
    const blanked = deriveBlankStem(questionSnippet || questionText, ans);
    if (blanked) {
      questionText = blanked;
    } else if (!questionText.includes('___')) {
      return null;
    }
    return {
      source_page: sourcePage,
      target_term: targetTerm || ans,
      source_snippet: sourceSnippet,
      question_snippet: questionSnippet,
      answer_snippet: answerSnippet || ans,
      tier,
      variant_type: 'sentence',
      question_text: questionText,
      choices: [],
      correct_answer_index: null,
      correct_answer_indices: null,
      expected_text_answers: [ans],
    };
  }

  if (!questionText) return null;
  if (!Array.isArray(item.choices) || item.choices.some((c) => typeof c !== 'string')) return null;

  const deduped = [];
  const seen = new Set();
  for (const rawChoice of item.choices) {
    const cleaned = cleanChoicePrefix(rawChoice);
    if (!cleaned) continue;
    const k = cleaned.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      deduped.push(cleaned);
    }
  }
  if (deduped.length !== 4) return null;

  if (vType === 'checkbox') {
    if (!Array.isArray(item.correct_answer_indices)) return null;
    const indices = Array.from(
      new Set(item.correct_answer_indices.map((x) => parseStrictIntIndex(x, 4)).filter((x) => x !== null))
    );
    if (!indices.length) return null;
    return {
      source_page: sourcePage,
      target_term: targetTerm,
      source_snippet: sourceSnippet,
      question_snippet: questionSnippet,
      answer_snippet: answerSnippet,
      tier,
      variant_type: 'checkbox',
      question_text: questionText,
      choices: deduped,
      correct_answer_index: null,
      correct_answer_indices: indices,
      expected_text_answers: null,
    };
  }

  // mcq / situational
  let correctIdx = parseStrictIntIndex(item.correct_answer_index, 4);
  const snippetIdx = matchChoiceByAnswerSnippet(deduped, answerSnippet);
  if (snippetIdx !== null) {
    correctIdx = snippetIdx;
  }
  if (correctIdx === null) return null;

  // Verify grounding if pageText is provided (non-blocking: still returns item, maker computes verified/unverified)
  if (pageText && sourceSnippet && !fuzzyIncludes(pageText, sourceSnippet)) {
    // Keep item; computeDataClassification will mark unverified for review
  }

  return {
    source_page: sourcePage,
    target_term: targetTerm,
    source_snippet: sourceSnippet,
    question_snippet: questionSnippet,
    answer_snippet: answerSnippet,
    tier,
    variant_type: vType,
    question_text: questionText,
    choices: deduped,
    correct_answer_index: correctIdx,
    correct_answer_indices: null,
    expected_text_answers: null,
  };
}

const QUESTIONS_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          target_term: { type: 'string' },
          source_snippet: { type: 'string' },
          question_snippet: { type: 'string' },
          answer_snippet: { type: 'string' },
          source_page: { type: 'integer' },
          tier: { type: 'integer' },
          variant_type: { type: 'string' },
          question_text: { type: 'string' },
          choices: { type: 'array', items: { type: 'string' } },
          correct_answer_index: { type: ['integer', 'null'] },
          correct_answer_indices: { type: ['array', 'null'], items: { type: 'integer' } },
          expected_text_answers: { type: ['array', 'null'], items: { type: 'string' } },
        },
        required: ['target_term', 'source_snippet', 'answer_snippet', 'variant_type', 'question_text', 'choices'],
      },
    },
  },
  required: ['questions'],
};

function exampleForType(questionType) {
  if (questionType === 'true_false') {
    return '{"questions":[{"target_term":"Encryption","source_snippet":"Encryption converts plaintext into ciphertext.","question_snippet":"Encryption converts plaintext into ciphertext.","answer_snippet":"ciphertext","source_page":1,"tier":1,"variant_type":"true_false","question_text":"Encryption converts plaintext into ciphertext.","choices":["True","False"],"correct_answer_index":0}]}';
  }
  if (questionType === 'sentence') {
    return '{"questions":[{"target_term":"ciphertext","source_snippet":"Encryption converts plaintext into ciphertext.","question_snippet":"Encryption converts plaintext into ciphertext.","answer_snippet":"ciphertext","source_page":1,"tier":1,"variant_type":"sentence","question_text":"Encryption converts plaintext into ___.","choices":[],"correct_answer_index":null,"expected_text_answers":["ciphertext"]}]}';
  }
  return '{"questions":[{"target_term":"Encryption","source_snippet":"Encryption converts plaintext into ciphertext.","question_snippet":"Encryption converts plaintext into ciphertext.","answer_snippet":"Encryption","source_page":1,"tier":1,"variant_type":"mcq","question_text":"Which process converts plaintext into ciphertext?","choices":["Encryption","Hashing","Tokenization","Compression"],"correct_answer_index":0}]}';
}

function buildShuffledMcqChoices(correctAnswer, distractors) {
  const all = [correctAnswer, ...distractors.slice(0, 3)];
  // Deterministic-friendly Fisher-Yates shuffle
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return {
    choices: all,
    correctIndex: all.indexOf(correctAnswer),
  };
}

async function verifyAndEnrichCandidate(cand, questionType) {
  if (questionType === 'sentence') {
    const sys = 'Return ONLY JSON: {"valid":true} or {"valid":false}. Answer true only if the fill-in-the-blank question is clear, valid, and worth studying.';
    const user = `Source: ${cand.source_snippet}\nQuestion: ${cand.draft_stem}\nAnswer: ${cand.correct_answer}`;
    const raw = await qwenGenerate(sys, user, { json: true, maxTokens: 80, temperature: 0 });
    const parsed = parseJsonSafe(raw);
    if (parsed?.valid === false) return null;
    return {
      source_page: cand.source_page,
      target_term: cand.target_term,
      source_snippet: cand.source_snippet,
      question_snippet: cand.question_snippet,
      answer_snippet: cand.answer_snippet,
      tier: cand.tier,
      variant_type: 'sentence',
      question_text: cand.draft_stem,
      choices: [],
      correct_answer_index: null,
      correct_answer_indices: null,
      expected_text_answers: [cand.correct_answer],
    };
  }

  if (questionType === 'true_false') {
    const sys = 'Return ONLY JSON: {"valid":true,"question_text":"declarative statement","is_true":true}.';
    const user = `Convert this grounded fact into a clear True/False statement:\nSource: ${cand.source_snippet}\nFact: ${cand.question_snippet}`;
    const raw = await qwenGenerate(sys, user, { json: true, maxTokens: 160, temperature: 0.2 });
    const parsed = parseJsonSafe(raw);
    if (parsed?.valid === false || !parsed?.question_text) return null;
    const isTrue = typeof parsed.is_true === 'boolean' ? parsed.is_true : true;
    return {
      source_page: cand.source_page,
      target_term: cand.target_term,
      source_snippet: cand.source_snippet,
      question_snippet: cand.question_snippet,
      answer_snippet: cand.answer_snippet,
      tier: cand.tier,
      variant_type: 'true_false',
      question_text: String(parsed.question_text).trim(),
      choices: ['True', 'False'],
      correct_answer_index: isTrue ? 0 : 1,
      correct_answer_indices: null,
      expected_text_answers: null,
    };
  }

  // mcq / situational: lock correct_answer from Stage 1, ask Qwen only to validate + write 3 distractors
  const sys = 'Return ONLY JSON: {"valid":true,"question_text":"...","distractors":["...","...","..."]}. Distractors must be plausible, concise, and distinct from the correct answer.';
  const user = [
    `Source: ${cand.source_snippet}`,
    `Draft Question: ${cand.draft_stem}`,
    `Locked Correct Answer: ${cand.correct_answer}`,
  ].join('\n');

  const raw = await qwenGenerate(sys, user, { json: true, maxTokens: 320, temperature: 0.25 });
  const parsed = parseJsonSafe(raw);
  if (parsed?.valid === false) return null;

  const correctNorm = cleanChoicePrefix(cand.correct_answer).toLowerCase();
  const seen = new Set([correctNorm]);
  const distractors = [];
  for (const d of (Array.isArray(parsed?.distractors) ? parsed.distractors : [])) {
    const cleaned = cleanChoicePrefix(d);
    if (!cleaned) continue;
    const k = cleaned.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      distractors.push(cleaned);
    }
  }
  if (distractors.length < 3) return null;

  const { choices, correctIndex } = buildShuffledMcqChoices(cleanChoicePrefix(cand.correct_answer), distractors);
  return {
    source_page: cand.source_page,
    target_term: cand.target_term,
    source_snippet: cand.source_snippet,
    question_snippet: cand.question_snippet,
    answer_snippet: cand.answer_snippet,
    tier: cand.tier,
    variant_type: questionType === 'situational' ? 'situational' : 'mcq',
    question_text: String(parsed?.question_text || cand.draft_stem).trim(),
    choices,
    correct_answer_index: correctIndex,
    correct_answer_indices: null,
    expected_text_answers: null,
  };
}

export async function qwenGenerateFromPages(pages, { count = 5, questionType = 'mcq', topic = '', onProgress } = {}) {
  // Stage 1: Deterministic NL-Indicator extraction (locks answers & snippets)
  if (questionType !== 'checkbox') {
    const candidates = extractNlCandidates(pages, { maxCandidates: Math.max(count * 2, 10) });
    if (candidates.length > 0) {
      const nlResults = [];
      for (let i = 0; i < candidates.length && nlResults.length < count; i++) {
        onProgress?.(i + 1, Math.min(candidates.length, count));
        try {
          const item = await verifyAndEnrichCandidate(candidates[i], questionType);
          if (item) nlResults.push(item);
        } catch {
          // Skip invalid candidate
        }
      }
      if (nlResults.length > 0) return nlResults.slice(0, count);
    }
  }

  // Fallback: Direct Qwen chunk generation (e.g. for checkbox or prose without NL indicators)
  const systemPrompt = [
    'You are an educational quiz generator. Return ONLY JSON matching the schema.',
    'Every question MUST be grounded in the [Page N] excerpts. Never use "A.", "B." prefixes in choices. Provide exactly 4 distinct choices for MCQ/checkbox/situational.',
    `Example:\n${exampleForType(questionType)}`,
  ].join('\n');

  const budget = computePageBudgetChars(systemPrompt, 4096, 350);
  const chunks = planPageChunks(pages, budget);
  if (!chunks.length) throw new Error('No page text available for Qwen.');

  const pageMap = new Map(pages.map((p) => [Number(p.page_no), String(p.extracted_text || p.text || '')]));
  const results = [];

  for (let i = 0; i < chunks.length && results.length < count; i++) {
    const chunk = chunks[i];
    onProgress?.(i + 1, chunks.length);
    const need = Math.min(2, count - results.length);
    const excerpt = chunk.map((p) => `[Page ${p.page_no}]\n${p.text}`).join('\n\n');
    const userPrompt = `Generate exactly ${need} "${questionType}" question(s)${topic ? ` focused on "${topic}"` : ''} from these excerpts:\n\n${excerpt}`;
    const fallbackPage = chunk[0]?.page_no || 1;

    let validChunkItems = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await qwenGenerate(systemPrompt, userPrompt, {
          json: true,
          jsonSchema: QUESTIONS_SCHEMA,
          maxTokens: 1100,
          temperature: attempt === 0 ? 0.3 : 0,
        });
        const parsed = parseJsonSafe(raw);
        const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.questions) ? parsed.questions : []);
        validChunkItems = arr
          .map((it) => validateAndNormalizeItem(it, {
            fallbackPage,
            expectedType: questionType,
            pageText: pageMap.get(Number(it?.source_page) || fallbackPage) || '',
          }))
          .filter(Boolean);
        if (validChunkItems.length > 0) break;
      } catch {
        // Retry once at temperature 0
      }
    }
    results.push(...validChunkItems);
  }

  if (!results.length) {
    throw new Error('Qwen returned no valid questions. Try the 1.5B or 3B preset, or another page.');
  }
  return results.slice(0, count);
}

export async function qwenGenerateFromSnippet(snippet, variantType = 'mcq') {
  const sys = `Create 1 grounded "${variantType}" question from the snippet. Return ONLY JSON.\nExample:\n${exampleForType(variantType)}`;
  const user = `Snippet:\n"""\n${snippet}\n"""`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await qwenGenerate(sys, user, {
        json: true,
        maxTokens: 700,
        temperature: attempt === 0 ? 0.3 : 0,
      });
      const parsed = parseJsonSafe(raw);
      const item = Array.isArray(parsed?.questions) ? parsed.questions[0] : parsed;
      const valid = validateAndNormalizeItem(item, { expectedType: variantType, pageText: snippet });
      if (valid) return valid;
    } catch { /* retry */ }
  }
  throw new Error('Qwen could not produce a valid question from this highlight.');
}

export async function qwenGenerateVariant(q, mode) {
  const targetType = mode === 'rephrased' ? 'mcq' : mode;
  const sys = `Convert the question into a "${mode}" (${targetType}) question. Return ONLY JSON.\nExample:\n${exampleForType(targetType)}`;
  const user = [
    `Target Term: ${q.target_term}`,
    `Stem: ${q.defaultVariant?.question_text || ''}`,
    `Source: ${q.source_snippet || q.question_snippet || ''}`,
    `Answer: ${q.answer_snippet || ''}`,
  ].join('\n');

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await qwenGenerate(sys, user, {
        json: true,
        maxTokens: 700,
        temperature: attempt === 0 ? 0.35 : 0,
      });
      const parsed = parseJsonSafe(raw);
      const item = Array.isArray(parsed?.questions) ? parsed.questions[0] : parsed;
      const valid = validateAndNormalizeItem(item, {
        fallbackPage: q.source_page || 1,
        expectedType: targetType,
      });
      if (valid) return valid;
    } catch { /* retry */ }
  }
  throw new Error(`Qwen could not generate a valid ${mode} variant.`);
}

export async function qwenRegenerateChoices(q, correctText) {
  const sys = 'Return ONLY a JSON object: {"distractors":["...","...","..."]}. Distractors must be distinct from each other and from the correct answer.';
  const user = `Generate 3 plausible but incorrect distractors.\nQuestion: ${q.defaultVariant?.question_text || ''}\nCorrect Answer: ${correctText}\nContext: ${q.source_snippet || ''}`;
  const correctNorm = cleanChoicePrefix(correctText).toLowerCase();

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await qwenGenerate(sys, user, {
        json: true,
        maxTokens: 350,
        temperature: attempt === 0 ? 0.4 : 0,
      });
      const parsed = parseJsonSafe(raw);
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.distractors) ? parsed.distractors : []);
      const seen = new Set([correctNorm]);
      const distinct = [];
      for (const d of arr) {
        const cleaned = cleanChoicePrefix(d);
        if (!cleaned) continue;
        const k = cleaned.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          distinct.push(cleaned);
        }
      }
      if (distinct.length >= 3) return distinct.slice(0, 3);
    } catch { /* retry */ }
  }
  throw new Error('Qwen could not generate 3 distinct distractors.');
}

export async function qwenRewriteStem(q) {
  const sys = 'Return ONLY a JSON object: {"question_text":"..."}.';
  const user = `Rewrite this question stem clearly while preserving its exact meaning and answer.\nOriginal: ${q.defaultVariant?.question_text || ''}\nAnswer: ${q.answer_snippet || q.target_term || ''}`;
  const raw = await qwenGenerate(sys, user, { json: true, maxTokens: 250, temperature: 0.3 });
  const parsed = parseJsonSafe(raw);
  const stem = String(parsed?.question_text || '').trim();
  if (!stem) throw new Error('Qwen returned an empty stem.');
  return stem;
}
