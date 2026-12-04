// Ported from online-quiz-maker (ai-api-calls.js & variant-generation.js & snippet-question-generation.js).
// 3-tier sequential scanning pipeline + answer location resolution + snippet-to-question generation.

import { computePageBudgetChars, getSelectedQwenPresetKey, planPageChunks, QWEN_PRESETS } from '../qwen-local.js';
import {
  cleanExtractedText,
  fuzzyIncludes,
  narrowQuestionSnippet,
  normalizeTermKey,
  toClampPrompt,
} from './text-utils.js';
import {
  buildPagesPrompt,
  collectTargetTerms,
  FAST_SINGLE_PASS_PROMPT,
  formatTierSystemPrompt,
  mergeTerms,
  safeParseAIJson,
  TIER_SYSTEM_PROMPTS,
  QWEN_SPLIT_REPAIR_PROMPT,
  QWEN_SPLIT_REPAIR_JSON_SCHEMA,
  QWEN_SPLIT_DISTRACTORS_PROMPT,
  QWEN_SPLIT_DISTRACTORS_JSON_SCHEMA,
  QWEN_MINIMAL_SYSTEM_PROMPT,
  QWEN_MINIMAL_JSON_SCHEMA,
} from './prompt-builders.js';
import { deriveTargetTerm } from './field-sync.js';
import { buildDocumentTopicOutline, extractNlCandidates, hasStemLeak } from './nl-aqg.js';
import { isN8nMirrorEnabled, mirrorToN8n } from './n8n-mirror.js';
import {
  callAi,
  ensureProviderReady,
  getActiveModel,
  getActiveProvider,
  isGeminiModelNotFoundError,
  isLocalSmallQwenModel,
  providerNeedsThrottle,
} from './ai-provider.js';

function makeAbortError() {
  const err = new Error('Scan cancelled.');
  err.name = 'AbortError';
  err.isCancelled = true;
  return err;
}

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(makeAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function getPageText(pages, pageNum) {
  const page = (pages || []).find((p) => Number(p.pageNumber ?? p.page_no) === Number(pageNum));
  return page ? cleanExtractedText(page.text ?? page.extracted_text ?? '') : null;
}

function normalizePagesInput(pages) {
  return (pages || []).map((p) => ({
    pageNumber: Number(p.pageNumber ?? p.page_no ?? 1),
    text: String(p.text ?? p.extracted_text ?? ''),
  }));
}

export function stripChoicePrefix(text) {
  return String(text || '').replace(/^(?:[A-D][.)]\s*|\d+[.)]\s*)/i, '').trim();
}

export function verifyAndRepairChoiceIndex(choices, rawIndex, answerSnippet) {
  const normSnippet = String(answerSnippet || '').trim().toLowerCase();
  if (normSnippet && Array.isArray(choices) && choices.length > 0) {
    let exactMatchIdx = -1;
    let matchCount = 0;
    for (let i = 0; i < choices.length; i++) {
      const cNorm = String(choices[i] || '').trim().toLowerCase();
      if (cNorm === normSnippet || (normSnippet.length >= 3 && cNorm.includes(normSnippet))) {
        exactMatchIdx = i;
        matchCount++;
      }
    }
    if (matchCount === 1 && exactMatchIdx >= 0) {
      return exactMatchIdx;
    }
  }

  const idx = Number(rawIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= (choices?.length || 0)) {
    return null;
  }
  return idx;
}

export function normalizeClampVariant(raw, targetTerm) {
  if (!raw || typeof raw.sentence !== 'string' || !raw.sentence.trim()) return null;
  const sentence = cleanExtractedText(raw.sentence);
  const questionText = toClampPrompt(sentence, targetTerm);
  if (!questionText) return null;

  if (!Array.isArray(raw.choices) || raw.choices.length < 2) return null;
  const rawChoices = raw.choices.map((c) => cleanExtractedText(stripChoicePrefix(String(c ?? ''))));
  if (rawChoices.some((c) => !c)) return null;

  const choices = [];
  const seenChoices = new Set();
  for (const c of rawChoices) {
    const k = c.toLowerCase();
    if (!seenChoices.has(k)) {
      seenChoices.add(k);
      choices.push(c);
    }
  }
  if (choices.length < 2) return null;

  const rawIndex = Number(raw.correctAnswerIndex ?? raw.correct_answer_index);
  const correctAnswerIndex = verifyAndRepairChoiceIndex(choices, rawIndex, raw.answerSnippet);
  if (correctAnswerIndex == null) return null;

  return {
    variant_type: 'mcq',
    stem_style: 'blank',
    question_text: questionText,
    choices,
    correct_answer_index: correctAnswerIndex,
  };
}

export function parseClampVariantSet(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const targetTerm = typeof (parsed.targetTerm ?? parsed.target_term) === 'string'
    ? cleanExtractedText(parsed.targetTerm ?? parsed.target_term)
    : '';
  if (!parsed.variants) {
    if (typeof parsed.question === 'string' || typeof parsed.sentence === 'string') {
      return normalizeClampVariant({
        sentence: parsed.sentence || parsed.question,
        choices: parsed.choices,
        correctAnswerIndex: parsed.correctAnswerIndex ?? parsed.correct_answer_index,
        answerSnippet: parsed.answerSnippet,
      }, targetTerm);
    }
    return null;
  }
  const v = parsed.variants;
  let rawClamp = null;
  if (Array.isArray(v)) {
    rawClamp = v.find((x) => x && x.type === 'clamp') || null;
  } else if (typeof v === 'object') {
    rawClamp = v.clamp || null;
  }
  return normalizeClampVariant(rawClamp, targetTerm);
}

// Answer validation chain:
//   1. inside container snippet -> 'inside'
//   2. on AI-stated answerPage   -> 'outside', that page
//   3. on any other page (sourcePage first, then nearest preceding, then following) -> 'outside', that page
//   4. nowhere -> '' (unclassified)
export function resolveAnswerLocation(answerRaw, containerSnippet, sourcePage, statedPage, pages) {
  const none = { answerSnippet: '', answerScope: 'inside', answerPage: null };
  if (!answerRaw || !answerRaw.trim()) return none;

  if (containerSnippet && fuzzyIncludes(containerSnippet, answerRaw)) {
    return { answerSnippet: answerRaw, answerScope: 'inside', answerPage: null };
  }

  if (Number.isInteger(statedPage)) {
    const text = getPageText(pages, statedPage);
    if (text != null && fuzzyIncludes(text, answerRaw)) {
      return { answerSnippet: answerRaw, answerScope: 'outside', answerPage: statedPage };
    }
  }

  const pageNums = (pages || []).map((p) => Number(p.pageNumber ?? p.page_no));
  const preceding = pageNums.filter((n) => n < sourcePage).sort((a, b) => b - a);
  const following = pageNums.filter((n) => n > sourcePage).sort((a, b) => a - b);
  const order = (pageNums.includes(sourcePage) ? [sourcePage] : []).concat(preceding, following);
  for (const n of order) {
    const text = getPageText(pages, n);
    if (text != null && fuzzyIncludes(text, answerRaw)) {
      return { answerSnippet: answerRaw, answerScope: 'outside', answerPage: n };
    }
  }
  return none;
}

export function parseAiQuestions(rawText, fallbackPage, tier, registry, pages) {
  const parsed = safeParseAIJson(rawText);
  if (!parsed) throw new Error('The AI response was not valid JSON.');

  const list = Array.isArray(parsed) ? parsed
    : Array.isArray(parsed.collections) ? parsed.collections
      : Array.isArray(parsed.questions) ? parsed.questions
        : null;
  if (!list) throw new Error('The AI response did not include a "collections" array.');

  const cleaned = [];
  for (const item of list) {
    if (!item) continue;
    const clamp = parseClampVariantSet(item);
    if (!clamp) continue;

    const rawPage = item.sourcePage ?? item.page;
    const sourcePage = Number.isFinite(Number(rawPage)) ? Number(rawPage) : fallbackPage;
    const cleanedPageText = getPageText(pages, sourcePage) || '';
    const questionSnippetRaw = typeof (item.questionSnippet ?? item.containerSnippet) === 'string'
      ? (item.questionSnippet ?? item.containerSnippet)
      : '';
    const sourceSnippet = fuzzyIncludes(cleanedPageText, questionSnippetRaw) ? questionSnippetRaw : '';

    const answerSnippetRaw = typeof item.answerSnippet === 'string' ? item.answerSnippet : '';
    const statedAnswerPage = Number.isInteger(Number(item.answerPage)) && item.answerPage !== null && item.answerPage !== ''
      ? Number(item.answerPage)
      : null;

    const resolved = resolveAnswerLocation(answerSnippetRaw, sourceSnippet, sourcePage, statedAnswerPage, pages);
    let { answerSnippet, answerScope, answerPage } = resolved;
    let targetTerm = typeof (item.targetTerm ?? item.target_term) === 'string'
      ? cleanExtractedText(item.targetTerm ?? item.target_term)
      : '';

    const effectiveTier = tier === 'fast'
      ? ([1, 2, 3].includes(Number(item.tier)) ? Number(item.tier) : 1)
      : tier;

    let definitionType = 'new';
    if ((tier === 2 || tier === 'fast') && item.definitionType === 'extension') {
      const registryKey = normalizeTermKey(targetTerm);
      const parent = registryKey && registry ? registry.get(registryKey) : null;
      if (parent) {
        definitionType = 'extension';
        targetTerm = parent.targetTerm;
        answerSnippet = parent.answerSnippet;
        if (!answerSnippet) {
          answerScope = 'inside';
          answerPage = null;
        } else if (sourceSnippet && fuzzyIncludes(sourceSnippet, answerSnippet)) {
          answerScope = 'inside';
          answerPage = null;
        } else {
          const parentText = getPageText(pages, parent.answerPage);
          if (parentText != null && fuzzyIncludes(parentText, answerSnippet)) {
            answerScope = 'outside';
            answerPage = parent.answerPage;
          } else {
            answerSnippet = '';
            answerScope = 'inside';
            answerPage = null;
          }
        }
      }
    }

    if (definitionType === 'new' && registry) {
      const registryKey = normalizeTermKey(targetTerm);
      if (registryKey && !registry.has(registryKey)) {
        registry.set(registryKey, {
          targetTerm,
          answerSnippet,
          answerPage: answerScope === 'outside' ? answerPage : sourcePage,
          answerScope,
        });
      }
    }

    const narrowed = sourceSnippet
      ? narrowQuestionSnippet(sourceSnippet, {
        questionText: clamp.question_text,
        answerSnippet,
        targetTerm,
      })
      : { snippet: '', narrowed: false };
    const questionSnippet = narrowed.narrowed ? narrowed.snippet : sourceSnippet;

    cleaned.push({
      source_page: sourcePage,
      target_term: targetTerm,
      source_snippet: sourceSnippet,
      question_snippet: questionSnippet,
      answer_snippet: answerSnippet,
      answer_scope: answerScope,
      answer_page: answerPage,
      tier: effectiveTier,
      definition_type: definitionType,
      variant_type: clamp.variant_type,
      stem_style: clamp.stem_style,
      question_text: clamp.question_text,
      choices: clamp.choices,
      correct_answer_index: clamp.correct_answer_index,
      correct_answer_indices: null,
      expected_text_answers: null,
    });
  }
  return cleaned;
}

function formatChunkPageRange(pages) {
  const nums = (pages || [])
    .map((p) => Number(p?.pageNumber ?? p?.page_no ?? 1))
    .filter((n) => Number.isFinite(n));
  if (nums.length === 0) return '1';
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return min === max ? String(min) : `${min}–${max}`;
}

function capSentPrompt(systemPrompt, userPrompt, maxChars = 6144) {
  const combined = `[SYSTEM]\n${String(systemPrompt || '')}\n\n[USER]\n${String(userPrompt || '')}`;
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars)}\n… [truncated]`;
}

function fnv1aHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function buildShuffledMcqChoices(correctAnswer, rawDistractors, seedStr = '') {
  const cleanCorrect = cleanExtractedText(stripChoicePrefix(String(correctAnswer ?? '')));
  if (!cleanCorrect) return null;

  const distractors = [];
  const seen = new Set([cleanCorrect.toLowerCase()]);
  for (const raw of (Array.isArray(rawDistractors) ? rawDistractors : [])) {
    const cleaned = cleanExtractedText(stripChoicePrefix(String(raw ?? '')));
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    distractors.push(cleaned);
    if (distractors.length >= 3) break;
  }
  if (distractors.length < 1) return null;

  const choices = [cleanCorrect, ...distractors];
  let state = fnv1aHash(`${seedStr}|${choices.join('|')}`) || 1;
  for (let i = choices.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const tmp = choices[i];
    choices[i] = choices[j];
    choices[j] = tmp;
  }

  return {
    choices,
    correct_answer_index: choices.indexOf(cleanCorrect),
  };
}

function registerNewTerm(registry, targetTerm, answerSnippet, answerScope, answerPage, sourcePage) {
  if (!registry) return;
  const registryKey = normalizeTermKey(targetTerm);
  if (registryKey && !registry.has(registryKey)) {
    registry.set(registryKey, {
      targetTerm,
      answerSnippet,
      answerPage: answerScope === 'outside' ? answerPage : sourcePage,
      answerScope,
    });
  }
}

function normDistractorKey(str) {
  return cleanExtractedText(String(str || ''))
    .toLowerCase()
    .replace(/^(?:in|on|at|by|for|the|a|an)\s+/i, '')
    .replace(/\s+(?:approach|method|methodology|concept|technique|process|model)$/i, '')
    .replace(/[\s_-]+/g, '');
}

function isSafeQuestionRewrite(cand, rewritten, distractors = []) {
  const q = String(rewritten || '').trim();
  if (q.length < 10) return false;
  // Reject non-question declarative/imperative rewrites lacking a blank or '?'
  if (!q.includes('___') && !/\?\s*$/.test(q)) return false;

  const qLower = q.toLowerCase();
  const ans = String(cand.correct_answer || '').trim();
  // Reject stem leaks (literal, acronym-expansion initials, root & multi-word content overlap)
  if (hasStemLeak(q, ans, { indicator: cand.indicator })) return false;
  // Layer 4: Reject Qwen rewrite inversions ONLY when locked answer is an acronym (e.g. ddbms)
  const isAcronymAns = /^[A-Za-z]{2,8}$/.test(ans) && ((ans === ans.toUpperCase() && /[A-Z]/.test(ans)) || (ans.toLowerCase().match(/[aeiouy]/g) || []).length <= 2);
  if (cand.indicator !== 'acronym' && isAcronymAns && /^What\s+(?:is|are)\s+(?:a|an|the)\s+.{15,}\?$/i.test(q)) {
    return false;
  }
  // Reject rewrites that name one of the distractors verbatim (often indicates Q↔A inversion)
  for (const d of distractors || []) {
    const dLower = String(d || '').trim().toLowerCase();
    if (dLower.length >= 4 && qLower.includes(dLower)) return false;
  }
  return true;
}

function backfillDistractors(cand, rawDistractors) {
  const ansLower = String(cand.correct_answer || '').trim().toLowerCase();
  const ansNorm = normDistractorKey(ansLower);
  const seen = new Set([ansLower]);
  const seenNorm = new Set(ansNorm ? [ansNorm] : []);
  const out = [];
  for (const d of Array.isArray(rawDistractors) ? rawDistractors : []) {
    const clean = cleanExtractedText(stripChoicePrefix(String(d ?? '')));
    const key = clean.toLowerCase();
    const norm = normDistractorKey(key);
    if (!clean || seen.has(key) || (norm && seenNorm.has(norm))) continue;
    // Reject substring-echo distractors (e.g. "Data leakage through database fingerprinting" for "Database fingerprinting")
    if ((ansLower.length >= 6 && key.includes(ansLower)) || (key.length >= 6 && ansLower.includes(key))) continue;
    seen.add(key);
    if (norm) seenNorm.add(norm);
    out.push(clean);
    if (out.length >= 3) break;
  }
  if (out.length < 3 && Array.isArray(cand.peer_terms)) {
    for (const p of cand.peer_terms) {
      const clean = cleanExtractedText(String(p ?? ''));
      const key = clean.toLowerCase();
      const norm = normDistractorKey(key);
      if (!clean || seen.has(key) || (norm && seenNorm.has(norm))) continue;
      if ((ansLower.length >= 6 && key.includes(ansLower)) || (key.length >= 6 && ansLower.includes(key))) continue;
      seen.add(key);
      if (norm) seenNorm.add(norm);
      out.push(clean);
      if (out.length >= 3) break;
    }
  }
  return out;
}

/** Reading-comprehension meta-references (\"as described in the text\") that test the passage, not the concept. */
export const META_REFERENCE_STEM_RE = /\b(?:as\s+described\s+in\s+the\s+(?:text|passage|slide|document|reading)|according\s+to\s+the\s+(?:text|passage|slide|document)|specifically\s+mentioned|mentioned\s+in\s+the\s+(?:text|passage|slide)|what\s+are\s+the\s+key\s+components\s+of|which\s+of\s+the\s+following\s+is\s+part\s+of\s+the\s+network\s+of\s+services)\b/i;

export function parseQwenFilterResponse(rawText, batch, tier, registry) {
  const parsed = safeParseAIJson(rawText);
  if (!parsed || !Array.isArray(parsed.items)) return null;

  const out = [];
  const seenIds = new Set();

  for (const item of parsed.items) {
    if (!item || item.keep !== true) continue;
    const id = Number(item.id);
    if (!Number.isInteger(id) || id < 0 || id >= batch.length || seenIds.has(id)) continue;
    seenIds.add(id);

    const cand = batch[id];
    const distractors = backfillDistractors(cand, item.distractors);
    const polishedQuestion = typeof item.question === 'string'
      ? cleanExtractedText(item.question)
      : '';
    const questionText = polishedQuestion && !META_REFERENCE_STEM_RE.test(polishedQuestion) && isSafeQuestionRewrite(cand, polishedQuestion, distractors)
      ? polishedQuestion
      : cand.draft_stem;
    const mcq = buildShuffledMcqChoices(cand.correct_answer, distractors, `${cand.draft_stem}|${cand.target_term}`);
    if (!mcq) continue;
    out.push(buildQwenMcqItem(cand, questionText, mcq, tier, registry));
  }

  return out;
}

function buildQwenMcqItem(cand, questionText, mcq, tier, registry) {
  const effectiveTier = tier === 'fast' ? 1 : tier;
  const answerScope = cand.answer_scope || 'inside';
  const answerPage = cand.answer_page ?? null;
  registerNewTerm(registry, cand.target_term, cand.answer_snippet, answerScope, answerPage, cand.source_page);
  return {
    source_page: cand.source_page,
    target_term: cand.target_term,
    source_snippet: cand.source_snippet,
    question_snippet: cand.question_snippet,
    answer_snippet: cand.answer_snippet,
    answer_scope: answerScope,
    answer_page: answerPage,
    tier: tier === 'fast' ? (cand.tier || effectiveTier) : effectiveTier,
    definition_type: cand.definition_type || 'new',
    variant_type: 'mcq',
    stem_style: cand.stem_style || 'blank',
    question_text: questionText,
    choices: mcq.choices,
    correct_answer_index: mcq.correct_answer_index,
    correct_answer_indices: null,
    expected_text_answers: null,
  };
}

// ---- 3-Stage Salvage & Split-Judge (local Qwen) ----
const SPLIT_MAX_CANDIDATES = 24;
const SPLIT_REPAIR_BATCH = 10;
const SPLIT_DISTRACTOR_BATCH = 6;
const SPLIT_DEDUP_OVERLAP = 0.65;
const SPLIT_SNIPPET_CHARS = 450;
const SPLIT_STOPWORDS = new Set('the a an of to in on for and or is are was were be by with as at from that this which what it its into'.split(' '));

const splitNorm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

function stemOverlap(a, b) {
  const A = new Set(splitNorm(a).split(' ').filter((t) => t && !SPLIT_STOPWORDS.has(t)));
  const B = new Set(splitNorm(b).split(' ').filter((t) => t && !SPLIT_STOPWORDS.has(t)));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

function chunkList(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Stage 1 global dedup: merge near-duplicates (same normalized answer + stem overlap >= 0.65), keeping the richer snippet. */
export function dedupNlCandidates(cands) {
  const kept = [];
  for (const c of cands || []) {
    const ans = splitNorm(c.correct_answer);
    const dup = kept.find((k) => splitNorm(k.correct_answer) === ans && stemOverlap(k.draft_stem, c.draft_stem) >= SPLIT_DEDUP_OVERLAP);
    if (!dup) kept.push({ ...c });
    else if (String(c.source_snippet || '').length > String(dup.source_snippet || '').length) dup.source_snippet = c.source_snippet;
  }
  return kept;
}

const isCleanRewrite = (cand, stem) => !META_REFERENCE_STEM_RE.test(stem) && isSafeQuestionRewrite(cand, stem);
const isCleanDraft = (cand, stem) => Boolean(stem) && !META_REFERENCE_STEM_RE.test(stem)
  && !hasStemLeak(stem, String(cand.correct_answer || '').trim(), { indicator: cand.indicator });

/**
 * Deterministic JS gate on Pass-1 output: accept Qwen's repaired stem only when leak/meta-free,
 * else fall back to draft_stem; drop when neither is clean or when it duplicates an accepted stem.
 */
export function gateRepairedStems(verdicts) {
  const accepted = [];
  for (const { cand, repaired } of verdicts) {
    const rewrite = cleanExtractedText(String(repaired || ''));
    const draft = String(cand.draft_stem || '').trim();
    const stem = rewrite && isCleanRewrite(cand, rewrite) ? rewrite : (isCleanDraft(cand, draft) ? draft : null);
    if (!stem) continue;
    const ns = splitNorm(stem);
    const ans = splitNorm(cand.correct_answer);
    const dup = accepted.some((g) => splitNorm(g.stem) === ns
      || (splitNorm(g.cand.correct_answer) === ans && stemOverlap(g.stem, stem) >= SPLIT_DEDUP_OVERLAP)
      || stemOverlap(g.stem, stem) >= 0.85);
    if (!dup) accepted.push({ cand, stem });
  }
  return accepted;
}

function parseSplitItems(rawText) {
  const parsed = safeParseAIJson(rawText);
  return parsed && Array.isArray(parsed.items) ? parsed.items : null;
}

async function runSplitJudge({ contentPages, tier, registry, existingTerms = [], callOpts, isQwenBrowser, emitActivity }) {
  const mirrorTrace = isN8nMirrorEnabled() ? {} : null;
  const coveredKeys = new Set();
  for (const term of existingTerms || []) {
    const k = normalizeTermKey(term);
    if (k) coveredKeys.add(k);
  }
  if (registry instanceof Map) {
    for (const k of registry.keys()) {
      if (k) coveredKeys.add(k);
    }
  }
  const rawCands = dedupNlCandidates(extractNlCandidates(contentPages, {
    maxCandidates: tier > 1 ? SPLIT_MAX_CANDIDATES * 2 : SPLIT_MAX_CANDIDATES,
    stemStyle: 'predicate',
    trace: mirrorTrace,
  }));
  const filteredCands = coveredKeys.size > 0
    ? rawCands.filter((c) => {
        const tk = normalizeTermKey(c.target_term);
        const ak = normalizeTermKey(c.correct_answer);
        return (!tk || !coveredKeys.has(tk)) && (!ak || !coveredKeys.has(ak));
      })
    : rawCands;
  const candidates = (filteredCands.length > 0 ? filteredCands : (tier === 1 ? rawCands : [])).slice(0, SPLIT_MAX_CANDIDATES);
  if (candidates.length < 1) return null;
  const topicOutline = buildDocumentTopicOutline(contentPages);
  const outlineBlock = topicOutline ? `DOCUMENT OUTLINE:\n${topicOutline}\n\n` : '';
  const rethrowIfCancelled = (err) => {
    if (callOpts.signal?.aborted || err?.isCancelled) throw err;
  };

  // Stage 2A: relevance + grounded repair (no distractors)
  const verdicts = [];
  let started = false;
  for (const batch of chunkList(candidates.map((cand, id) => ({ cand, id })), SPLIT_REPAIR_BATCH)) {
    const payload = batch.map(({ cand, id }) => ({
      id,
      draft_stem: cand.draft_stem,
      locked_answer: cand.correct_answer,
      source_snippet: String(cand.source_snippet || '').slice(0, SPLIT_SNIPPET_CHARS),
    }));
    const userPrompt = `${outlineBlock}Judge and repair these ${batch.length} candidate items:\n${JSON.stringify(payload, null, 1)}\n\nReturn ONLY valid JSON.`;
    if (!started) {
      started = true;
      emitActivity('chunk_start', {
        estTokens: Math.round((QWEN_SPLIT_REPAIR_PROMPT.length + userPrompt.length) / 3.2),
        sentPrompt: capSentPrompt(QWEN_SPLIT_REPAIR_PROMPT, userPrompt),
      });
    }
    let items = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        items = parseSplitItems(await callAi(QWEN_SPLIT_REPAIR_PROMPT, userPrompt, {
          ...callOpts,
          temperature: attempt === 2 ? 0.1 : callOpts.temperature,
          jsonSchema: isQwenBrowser ? QWEN_SPLIT_REPAIR_JSON_SCHEMA : null,
        }));
        if (items) break;
      } catch (err) {
        rethrowIfCancelled(err);
      }
    }
    if (!items) {
      emitActivity('chunk_retry', { error: 'Split-judge repair batch unparseable; dropping batch' });
      continue;
    }
    const seen = new Set();
    for (const item of items) {
      const id = Number(item?.id);
      if (item?.keep !== true || seen.has(id) || !batch.some((b) => b.id === id)) continue;
      seen.add(id);
      verdicts.push({ cand: candidates[id], id, repaired: item.repaired_stem });
    }
  }

  // JS gate (leak / meta-reference / cross-batch dedup)
  const survivors = gateRepairedStems(verdicts);
  if (survivors.length < 1) return { started, questions: [] };

  // Stage 2B: distractors only for survivors
  const out = [];
  for (const batch of chunkList(survivors.map((s, id) => ({ ...s, id })), SPLIT_DISTRACTOR_BATCH)) {
    const payload = batch.map(({ cand, stem, id }) => ({ id, stem, answer: cand.correct_answer }));
    const userPrompt = `Write 3 distractors for each of these ${batch.length} items:\n${JSON.stringify(payload, null, 1)}\n\nReturn ONLY valid JSON.`;
    let items = [];
    try {
      items = parseSplitItems(await callAi(QWEN_SPLIT_DISTRACTORS_PROMPT, userPrompt, {
        ...callOpts,
        jsonSchema: isQwenBrowser ? QWEN_SPLIT_DISTRACTORS_JSON_SCHEMA : null,
      })) || [];
    } catch (err) {
      rethrowIfCancelled(err);
    }
    for (const { cand, stem, id } of batch) {
      const hit = items.find((it) => Number(it?.id) === id);
      const distractors = backfillDistractors(cand, hit?.distractors);
      const mcq = buildShuffledMcqChoices(cand.correct_answer, distractors, `${stem}|${cand.target_term}`);
      if (mcq) out.push(buildQwenMcqItem(cand, stem, mcq, tier, registry));
    }
  }
  if (isN8nMirrorEnabled()) {
    mirrorToN8n('aqg', {
      event: 'aqg_split_judge',
      provider: getActiveProvider(),
      model: getActiveModel(),
      tier,
      pageCount: contentPages.length,
      topicOutline,
      traceCounts: mirrorTrace?.counts || null,
      sentToAi: mirrorTrace?.sentToAi || [],
      passedCapped: mirrorTrace?.passedCapped || [],
      blocked: (mirrorTrace?.blocked || []).slice(0, 60),
      skippedPages: mirrorTrace?.skippedPages || [],
      repairedCount: verdicts.length,
      gatedCount: survivors.length,
      finalCount: out.length,
      finalQuestions: out,
    });
  }
  return { started, questions: out };
}

function findSourcePageForSnippet(snippet, fallbackAnswer, contentPages, allPages) {
  const searchPool = [...(contentPages || []), ...(allPages || [])];
  const seenPages = new Set();
  const candidates = [];
  for (const p of searchPool) {
    const num = Number(p?.pageNumber ?? p?.page_no ?? 1);
    if (seenPages.has(num)) continue;
    seenPages.add(num);
    candidates.push({ num, text: cleanExtractedText(p?.text ?? p?.extracted_text ?? '') });
  }

  if (snippet) {
    for (const c of candidates) {
      if (c.text && fuzzyIncludes(c.text, snippet)) {
        return { sourcePage: c.num, sourceSnippet: snippet };
      }
    }
  }
  if (fallbackAnswer) {
    for (const c of candidates) {
      if (c.text && fuzzyIncludes(c.text, fallbackAnswer)) {
        return { sourcePage: c.num, sourceSnippet: '' };
      }
    }
  }
  const fallbackPage = Number(contentPages?.[0]?.pageNumber ?? contentPages?.[0]?.page_no ?? 1);
  return { sourcePage: fallbackPage, sourceSnippet: '' };
}

export function parseQwenMinimalResponse(rawText, contentPages, allPages, tier, registry) {
  const parsed = safeParseAIJson(rawText);
  if (!parsed) return null;

  const list = Array.isArray(parsed.questions)
    ? parsed.questions
    : Array.isArray(parsed) ? parsed : null;
  if (!list) return null;

  const out = [];
  const effectiveTier = tier === 'fast' ? 1 : tier;
  const lookupPages = (allPages && allPages.length > 0) ? allPages : contentPages;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const questionText = cleanExtractedText(item.question || item.sentence || '');
    const answerRaw = cleanExtractedText(item.answer || item.answerSnippet || '');
    const sourceSnippetRaw = cleanExtractedText(item.sourceSnippet || item.questionSnippet || '');
    if (!questionText || !answerRaw) continue;
    if (META_REFERENCE_STEM_RE.test(questionText)) continue;

    const mcq = buildShuffledMcqChoices(answerRaw, item.distractors, questionText);
    if (!mcq) continue;

    const { sourcePage, sourceSnippet } = findSourcePageForSnippet(
      sourceSnippetRaw,
      answerRaw,
      contentPages,
      lookupPages,
    );
    const { answerSnippet, answerScope, answerPage } = resolveAnswerLocation(
      answerRaw,
      sourceSnippet,
      sourcePage,
      null,
      lookupPages,
    );
    const targetTerm = deriveTargetTerm({ answer_snippet: answerSnippet || answerRaw }) || answerRaw;
    const narrowed = sourceSnippet
      ? narrowQuestionSnippet(sourceSnippet, {
        questionText,
        answerSnippet: answerSnippet || answerRaw,
        targetTerm,
      })
      : { snippet: '', narrowed: false };
    const questionSnippet = narrowed.narrowed ? narrowed.snippet : sourceSnippet;

    registerNewTerm(registry, targetTerm, answerSnippet, answerScope, answerPage, sourcePage);

    out.push({
      source_page: sourcePage,
      target_term: targetTerm,
      source_snippet: sourceSnippet,
      question_snippet: questionSnippet,
      answer_snippet: answerSnippet,
      answer_scope: answerScope,
      answer_page: answerPage,
      tier: effectiveTier,
      definition_type: 'new',
      variant_type: 'mcq',
      stem_style: 'blank',
      question_text: questionText,
      choices: mcq.choices,
      correct_answer_index: mcq.correct_answer_index,
      correct_answer_indices: null,
      expected_text_answers: null,
    });
  }

  return out;
}

export async function runTierPass(tier, contentPages, registry, existingTerms, allPages, statusOrOpts) {
  const onStatus = typeof statusOrOpts === 'function' ? statusOrOpts : statusOrOpts?.onStatus;
  const signal = typeof statusOrOpts === 'function' ? undefined : statusOrOpts?.signal;
  const onTiming = typeof statusOrOpts === 'function' ? undefined : statusOrOpts?.onTiming;
  const onActivity = typeof statusOrOpts === 'function' ? undefined : statusOrOpts?.onActivity;
  const pass = (typeof statusOrOpts === 'object' && statusOrOpts?.pass != null)
    ? statusOrOpts.pass
    : (typeof tier === 'number' ? tier : 1);
  const chunkIndex = (typeof statusOrOpts === 'object' && statusOrOpts?.chunkIndex != null) ? statusOrOpts.chunkIndex : 0;
  const totalChunks = (typeof statusOrOpts === 'object' && statusOrOpts?.totalChunks != null) ? statusOrOpts.totalChunks : 1;

  const activeProvider = getActiveProvider();
  const isQwenBrowser = activeProvider === 'qwen-browser';
  const isLocalQwen = isQwenBrowser || isLocalSmallQwenModel(activeProvider, getActiveModel(activeProvider));
  const pageRange = formatChunkPageRange(contentPages);

  const emitActivity = (type, extra = {}) => {
    onActivity?.({
      type,
      pass,
      chunkIndex,
      totalChunks,
      pageRange,
      estTokens: 0,
      questionCount: 0,
      rawText: '',
      error: null,
      ...extra,
    });
  };

  async function executeWithRetry({ systemPrompt, userPrompt, retrySuffix = '', jsonSchema = null, parseResult, requireNonEmpty = false, emitStart = true }) {
    const estTokens = Math.round((systemPrompt.length + userPrompt.length) / 3.2);
    const sentPrompt = capSentPrompt(systemPrompt, userPrompt);
    const callOpts = { json: true, signal, onStatus, onTiming, jsonSchema };
    let rawText;
    let attemptError = null;

    if (emitStart) {
      emitActivity('chunk_start', { estTokens, sentPrompt });
    }

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const temp = attempt === 2 ? 0.1 : undefined;
        const promptToUse = attempt === 2 && retrySuffix ? `${userPrompt}\n\n${retrySuffix}` : userPrompt;
        rawText = await callAi(systemPrompt, promptToUse, { ...callOpts, temperature: temp });

        let parsed = null;
        try {
          parsed = parseResult(rawText);
        } catch {
          parsed = null;
        }

        if (parsed === null) {
          if (attempt === 1) {
            emitActivity('chunk_retry', { estTokens, rawText: String(rawText || ''), error: 'Malformed or unparseable JSON response' });
            continue;
          }
          const parseErr = new Error(`AI parse empty or malformed output: ${String(rawText || '').slice(0, 300)}`);
          parseErr.code = 'AI_PARSE_EMPTY';
          emitActivity('chunk_error', { estTokens, rawText: String(rawText || ''), error: parseErr.message });
          throw parseErr;
        }

        if (Array.isArray(parsed) && parsed.length === 0) {
          if (requireNonEmpty) {
            if (attempt === 1) {
              emitActivity('chunk_retry', { estTokens, rawText: String(rawText || ''), error: 'Empty question array from local model' });
              continue;
            }
            const parseErr = new Error(`AI parse empty or malformed output: ${String(rawText || '').slice(0, 300)}`);
            parseErr.code = 'AI_PARSE_EMPTY';
            emitActivity('chunk_error', { estTokens, rawText: String(rawText || ''), error: parseErr.message });
            throw parseErr;
          }
          emitActivity('chunk_done', { estTokens, questionCount: 0, rawText: String(rawText || '') });
          return { questions: [], rawText: String(rawText || '') };
        }

        if (Array.isArray(parsed) && parsed.length > 0) {
          emitActivity('chunk_done', { estTokens, questionCount: parsed.length, rawText: String(rawText || '') });
          return { questions: parsed, rawText: String(rawText || '') };
        }

        if (attempt === 1) {
          emitActivity('chunk_retry', { estTokens, rawText: String(rawText || ''), error: 'Unexpected AI output shape' });
          continue;
        }
        const parseErr = new Error(`AI parse empty or malformed output: ${String(rawText || '').slice(0, 300)}`);
        parseErr.code = 'AI_PARSE_EMPTY';
        emitActivity('chunk_error', { estTokens, rawText: String(rawText || ''), error: parseErr.message });
        throw parseErr;
      } catch (err) {
        if (signal?.aborted || err?.isCancelled) {
          if (err && typeof err === 'object') {
            err.isCancelled = true;
            throw err;
          }
          throw makeAbortError();
        }
        attemptError = err;
        if (err?.code === 'AI_PARSE_EMPTY' && attempt === 2) {
          throw err;
        }
        if (activeProvider === 'gemini' && isGeminiModelNotFoundError(err)) {
          const model = getActiveModel('gemini');
          const wrapped = new Error(`Tier ${tier}: the selected model ("${model}") is no longer available. Choose another model in AI Settings.`);
          wrapped.isModelNotFound = true;
          emitActivity('chunk_error', { estTokens, rawText: String(rawText || ''), error: wrapped.message });
          throw wrapped;
        }
        if (attempt === 1) {
          emitActivity('chunk_retry', { estTokens, rawText: String(rawText || ''), error: err?.message || 'Request failed' });
        }
        if (attempt === 2) {
          const parseErr = new Error(`AI parse empty or malformed output: ${String(rawText || attemptError?.message || '').slice(0, 300)}`);
          parseErr.code = 'AI_PARSE_EMPTY';
          for (const flag of ['isCancelled', 'isContextOverflow', 'isLocalEndpointError', 'isModelNotFound']) {
            if (attemptError && attemptError[flag]) parseErr[flag] = true;
          }
          emitActivity('chunk_error', { estTokens, rawText: String(rawText || ''), error: parseErr.message });
          throw parseErr;
        }
      }
    }

    const preview = String(rawText || attemptError?.message || '').slice(0, 300);
    const parseErr = new Error(`AI parse empty or malformed output: ${preview}`);
    parseErr.code = 'AI_PARSE_EMPTY';
    for (const flag of ['isCancelled', 'isContextOverflow', 'isLocalEndpointError', 'isModelNotFound']) {
      if (attemptError && attemptError[flag]) parseErr[flag] = true;
    }
    emitActivity('chunk_error', { estTokens, rawText: String(rawText || ''), error: parseErr.message });
    throw parseErr;
  }

  if (isLocalQwen) {
    // 3-Stage Salvage & Split-Judge: NL-AQG + dedup -> Qwen repair -> JS gate -> Qwen distractors
    const isSmallQwen = isQwenBrowser && getSelectedQwenPresetKey() === 'small';
    let stage2EmittedStart = false;
    try {
      const split = await runSplitJudge({
        contentPages,
        tier,
        registry,
        existingTerms,
        callOpts: { json: true, signal, onStatus, onTiming },
        isQwenBrowser,
        emitActivity,
      });
      stage2EmittedStart = Boolean(split?.started);
      if (split?.questions.length > 0) {
        emitActivity('chunk_done', { questionCount: split.questions.length });
        return split.questions;
      }
      if (isSmallQwen) {
        emitActivity('chunk_done', { questionCount: 0 });
        return [];
      }
      if (split) {
        emitActivity('chunk_retry', { error: 'Split-judge kept 0 candidates; falling back to minimal direct generation' });
      }
    } catch (err) {
      if (signal?.aborted || err?.isCancelled) throw err;
      if (isSmallQwen) {
        emitActivity('chunk_done', { questionCount: 0 });
        return [];
      }
      stage2EmittedStart = true;
      emitActivity('chunk_retry', {
        rawText: '',
        error: `Split-judge failed (${err?.message || 'error'}); falling back to minimal direct generation`,
      });
    }
    if (isSmallQwen) {
      emitActivity('chunk_done', { questionCount: 0 });
      return [];
    }

    // Minimal-Schema Direct Fallback (4 fields instead of 8)
    const minimalSystemPrompt = formatTierSystemPrompt(QWEN_MINIMAL_SYSTEM_PROMPT, existingTerms);
    const minimalUserPrompt = 'Here is the extracted document text, broken into pages/slides:\n\n' +
      buildPagesPrompt(contentPages) +
      '\n\nReturn ONLY valid JSON matching the schema with at least 1 question.';
    const res = await executeWithRetry({
      systemPrompt: minimalSystemPrompt,
      userPrompt: minimalUserPrompt,
      retrySuffix: 'Return ONLY valid JSON matching the schema with at least 1 question.',
      jsonSchema: isQwenBrowser ? QWEN_MINIMAL_JSON_SCHEMA : null,
      parseResult: (raw) => parseQwenMinimalResponse(raw, contentPages, allPages, tier, registry),
      requireNonEmpty: true,
      emitStart: !stage2EmittedStart,
    });
    return res.questions;
  }

  const basePrompt = tier === 'fast' ? FAST_SINGLE_PASS_PROMPT : TIER_SYSTEM_PROMPTS[tier];
  const systemPrompt = formatTierSystemPrompt(basePrompt, existingTerms);
  const passInstruction = tier === 'fast'
    ? 'Generate the quiz questions now, following the rules exactly, and return only the JSON object.'
    : `Generate the Tier ${tier} quiz questions now, following the rules exactly, and return only the JSON object.`;
  const userPrompt = 'Here is the extracted document text, broken into pages/slides:\n\n' +
    buildPagesPrompt(contentPages) +
    `\n\n${passInstruction}`;
  const pageNo = contentPages[0].pageNumber ?? contentPages[0].page_no ?? 1;

  const res = await executeWithRetry({
    systemPrompt,
    userPrompt,
    retrySuffix: 'Return ONLY valid JSON matching the schema with at least 1 question.',
    jsonSchema: null,
    parseResult: (raw) => parseAiQuestions(raw, pageNo, tier, registry, allPages),
    requireNonEmpty: false,
    emitStart: true,
  });
  return res.questions;
}

const PASS_DEFS = [
  { tier: 1, label: 'Pass 1 of 3 — scanning top-tier concepts' },
  { tier: 2, label: 'Pass 2 of 3 — scanning bullet-by-bullet detail' },
  { tier: 3, label: 'Pass 3 of 3 — final sweep for missed details' },
];
const FAST_PASS_DEF = { tier: 'fast', label: 'Fast 1-pass scan — generating questions' };
const MAX_TERMS_IN_PROMPT = 30;

function trimPromptTerms(terms) {
  return Array.isArray(terms) ? terms.slice(-MAX_TERMS_IN_PROMPT) : terms;
}

export const LS_CHUNK_TOKENS = 'quiver.chunkTokens';
export const MIN_CHUNK_TOKENS = 400;
export const MAX_CHUNK_TOKENS = 3500;
export const DEFAULT_CHUNK_TOKENS = {
  'qwen-browser': 800,
  'openai-compatible': 800,
  gemini: 1200,
  openai: 1200,
};

const INTER_CHUNK_DELAY_MS = 1500;

function clampChunkTokens(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(MIN_CHUNK_TOKENS, Math.min(MAX_CHUNK_TOKENS, Math.round(parsed)));
}

export function getConfiguredChunkTokens(provider = getActiveProvider()) {
  const fallback = DEFAULT_CHUNK_TOKENS[provider] || 1200;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_CHUNK_TOKENS) : null;
    if (raw == null || raw === '') return fallback;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(MIN_CHUNK_TOKENS, Math.min(MAX_CHUNK_TOKENS, parsed));
  } catch {
    return fallback;
  }
}

export function getProviderChunkBudget(provider, probePrompt, customMaxTokens = null) {
  const fallback = DEFAULT_CHUNK_TOKENS[provider] || 1200;
  const targetDocTokens = customMaxTokens != null
    ? clampChunkTokens(Number(customMaxTokens) || fallback, fallback)
    : getConfiguredChunkTokens(provider);
  const targetChars = Math.max(700, Math.floor(targetDocTokens * 3.0));
  if (provider === 'qwen-browser') {
    const preset = QWEN_PRESETS[getSelectedQwenPresetKey()] || QWEN_PRESETS.medium;
    return Math.min(targetChars, computePageBudgetChars(probePrompt, preset.contextWindow || 4096));
  }
  return targetChars;
}

export function estimateScanPlan(rawPages, { provider = getActiveProvider(), model = getActiveModel(provider), mode = 'deep', maxChunkTokens = null } = {}) {
  const pages = normalizePagesInput(rawPages);
  const contentPages = pages.filter((p) => p.text && p.text.trim().length > 0);
  const basePrompt = mode === 'fast' ? FAST_SINGLE_PASS_PROMPT : TIER_SYSTEM_PROMPTS[1];
  const budget = getProviderChunkBudget(provider, basePrompt, maxChunkTokens);
  const chunks = planPageChunks(contentPages, budget);
  const totalDocChars = contentPages.reduce((sum, p) => sum + (p.text ? p.text.length : 0), 0);
  const totalChunkChars = chunks.reduce(
    (sum, chunk) => sum + chunk.reduce((cSum, p) => cSum + (p.text ? p.text.length : 0), 0),
    0,
  );
  const avgChunkChars = chunks.length > 0 ? totalChunkChars / chunks.length : 0;
  const chunkTokensBudget = maxChunkTokens != null
    ? clampChunkTokens(maxChunkTokens, getConfiguredChunkTokens(provider))
    : getConfiguredChunkTokens(provider);

  const totalPasses = mode === 'fast' ? 1 : 3;
  const usesAqg = isLocalSmallQwenModel(provider, model);

  let totalRequests = 0;
  let estInputTokensTotal = 0;
  let estOutputTokensTotal = 0;
  let estCandidates = 0;

  if (usesAqg && chunks.length > 0) {
    const outlineLen = Math.min(800, contentPages.length * 40);
    let pass1Input = 0;
    let pass1Output = 0;
    let pass1Reqs = 0;
    for (const ch of chunks) {
      const chChars = ch.reduce((s, p) => s + (p.text ? p.text.length : 0), 0);
      const isPlaceholder = ch.every((p) => /^x+$/i.test(String(p.text || '').trim()));
      let candsCount = 0;
      if (!isPlaceholder) {
        candsCount = dedupNlCandidates(extractNlCandidates(ch, {
          maxCandidates: SPLIT_MAX_CANDIDATES,
          stemStyle: 'predicate',
        })).length;
      } else {
        candsCount = Math.max(2, Math.min(SPLIT_MAX_CANDIDATES, Math.round(chChars / 320)));
      }
      if (candsCount < 1) {
        pass1Reqs += 1;
        pass1Input += Math.round((QWEN_MINIMAL_SYSTEM_PROMPT.length + chChars) / 3.2);
        pass1Output += Math.min(600, Math.max(180, Math.round(chChars / 6)));
      } else {
        estCandidates += candsCount;
        const repairBatches = Math.ceil(candsCount / SPLIT_REPAIR_BATCH);
        const survivors = Math.max(1, Math.round(candsCount * 0.65));
        const distractorBatches = Math.ceil(survivors / SPLIT_DISTRACTOR_BATCH);
        pass1Reqs += repairBatches + distractorBatches;
        pass1Input += Math.round((repairBatches * (QWEN_SPLIT_REPAIR_PROMPT.length + outlineLen) + candsCount * 320) / 3.2);
        pass1Input += Math.round((distractorBatches * QWEN_SPLIT_DISTRACTORS_PROMPT.length + survivors * 130) / 3.2);
        pass1Output += candsCount * 45 + survivors * 55;
      }
    }
    const deepFactor = totalPasses === 1 ? 1.0 : 1.5;
    totalRequests = Math.max(1, Math.round(pass1Reqs * deepFactor));
    estInputTokensTotal = Math.round(pass1Input * deepFactor);
    estOutputTokensTotal = Math.round(pass1Output * deepFactor);
  } else if (chunks.length > 0) {
    totalRequests = chunks.length * totalPasses;
    const perPassInput = chunks.reduce((sum, ch) => {
      const chChars = ch.reduce((s, p) => s + (p.text ? p.text.length : 0), 0);
      return sum + Math.round((basePrompt.length + chChars) / 3.2);
    }, 0);
    estInputTokensTotal = perPassInput * totalPasses;
    const estOutPerReq = Math.min(1200, Math.max(350, Math.round((avgChunkChars / 3.2) * 0.55)));
    estOutputTokensTotal = totalRequests * estOutPerReq;
  }

  return {
    totalPages: contentPages.length,
    chunkCount: chunks.length,
    docTokensTotal: Math.round(totalDocChars / 3.0),
    estTokensPerReq: Math.round((basePrompt.length + avgChunkChars) / 3.2),
    chunkTokensBudget,
    totalPasses,
    totalRequests,
    estInputTokensTotal,
    estOutputTokensTotal,
    estTotalTokens: estInputTokensTotal + estOutputTokensTotal,
    usesAqg,
    estCandidates,
  };
}

function mergeCoveredPages(existing, questions) {
  const set = new Set((existing || []).map(Number).filter((n) => Number.isFinite(n)));
  for (const q of questions || []) {
    const n = Number(q?.source_page);
    if (Number.isFinite(n)) set.add(n);
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function createScanSession(rawPages, { seedTerms = [], mode = 'deep', checkpoint = null, maxChunkTokens = null } = {}) {
  const pages = normalizePagesInput(rawPages);
  const contentPages = pages.filter((p) => p.text && p.text.trim().length > 0);
  if (contentPages.length === 0) {
    throw new Error('No extractable text was found to send to the AI.');
  }

  const resolvedMode = checkpoint?.mode || mode;
  return {
    pages,
    contentPages,
    mode: resolvedMode,
    totalPasses: resolvedMode === 'fast' ? 1 : 3,
    completedPasses: Number(checkpoint?.completedPasses) || 0,
    termRegistry: new Map(checkpoint?.termRegistry || []),
    accumulatedTerms: mergeTerms(checkpoint?.accumulatedTerms || [], seedTerms),
    coveredPages: Array.isArray(checkpoint?.coveredPages) ? checkpoint.coveredPages.slice() : [],
    savedCount: Number(checkpoint?.savedCount) || 0,
    maxChunkTokens: checkpoint?.maxChunkTokens ?? maxChunkTokens ?? null,
  };
}

export function serializeScanSession(session, extra = {}) {
  return {
    mode: session.mode,
    totalPasses: session.totalPasses,
    completedPasses: session.completedPasses,
    termRegistry: Array.from(session.termRegistry.entries()),
    accumulatedTerms: session.accumulatedTerms,
    coveredPages: session.coveredPages,
    savedCount: session.savedCount,
    maxChunkTokens: session.maxChunkTokens ?? null,
    ...extra,
  };
}

export async function runSingleScanPass(session, passNum, { signal, onStatus, onProgress, onTiming, onActivity, maxChunkTokens = null } = {}) {
  const { provider } = ensureProviderReady('Enter your Gemini or OpenAI API key in AI Settings first.');
  if (signal?.aborted) throw makeAbortError();

  const passDef = session.mode === 'fast'
    ? FAST_PASS_DEF
    : (PASS_DEFS[passNum - 1] || PASS_DEFS[0]);
  const { tier, label } = passDef;

  onProgress?.({
    stage: 'pass_start',
    pass: passNum,
    totalPasses: session.totalPasses,
    label,
    questionsCount: session.savedCount,
    coveredPages: mergeCoveredPages(session.coveredPages, []),
  });

  if (onStatus) onStatus(label);

  const probeBasePrompt = tier === 'fast' ? FAST_SINGLE_PASS_PROMPT : TIER_SYSTEM_PROMPTS[tier];
  const probePrompt = formatTierSystemPrompt(probeBasePrompt, trimPromptTerms(session.accumulatedTerms));
  const effectiveMaxChunkTokens = maxChunkTokens ?? session.maxChunkTokens ?? null;
  const budget = getProviderChunkBudget(provider, probePrompt, effectiveMaxChunkTokens);
  const chunks = planPageChunks(session.contentPages, budget);
  const out = [];

  try {
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) throw makeAbortError();
      if (onStatus) onStatus(`${label}${chunks.length > 1 ? ` — part ${i + 1} of ${chunks.length}` : ''}…`);
      let qs = [];
      try {
        qs = await runTierPass(
          tier,
          chunks[i],
          session.termRegistry,
          trimPromptTerms(session.accumulatedTerms),
          session.pages,
          { onStatus, signal, onTiming, onActivity, pass: passNum, chunkIndex: i, totalChunks: chunks.length },
        );
      } catch (err) {
        if (err && err.isContextOverflow) {
          console.warn(`Tier ${tier} part ${i + 1} skipped: context overflow`, err);
          continue;
        }
        throw err;
      }
      session.accumulatedTerms = mergeTerms(session.accumulatedTerms, collectTargetTerms(qs));
      out.push(...qs);
      onProgress?.({
        stage: 'chunk_done',
        pass: passNum,
        totalPasses: session.totalPasses,
        chunkIndex: i,
        totalChunks: chunks.length,
        questionsCount: session.savedCount + out.length,
        coveredPages: mergeCoveredPages(session.coveredPages, out),
      });
      if (chunks.length > 1 && i < chunks.length - 1 && providerNeedsThrottle(provider)) {
        await sleep(INTER_CHUNK_DELAY_MS, signal);
      }
    }
  } catch (err) {
    if ((signal?.aborted || err?.isCancelled) && out.length > 0) {
      const coveredPages = mergeCoveredPages(session.coveredPages, out);
      session.coveredPages = coveredPages;
      return {
        questions: out,
        passNum,
        totalPasses: session.totalPasses,
        completedPasses: session.completedPasses,
        coveredPages,
        stoppedEarly: true,
      };
    }
    if (signal?.aborted || err?.isCancelled) {
      if (err && typeof err === 'object') {
        err.isCancelled = true;
        throw err;
      }
      throw makeAbortError();
    }
    throw err;
  }

  session.completedPasses = Math.max(session.completedPasses, passNum);
  session.coveredPages = mergeCoveredPages(session.coveredPages, out);
  onProgress?.({
    stage: 'pass_done',
    pass: passNum,
    totalPasses: session.totalPasses,
    newCount: out.length,
    questionsCount: session.savedCount + out.length,
    coveredPages: session.coveredPages,
  });
  if (!isLocalSmallQwenModel(provider, getActiveModel(provider)) && out.length > 0) {
    mirrorToN8n('aqg', {
      event: 'aqg_scan_pass',
      provider,
      model: getActiveModel(provider),
      mode: session.mode,
      passNum,
      totalPasses: session.totalPasses,
      pageCount: session.contentPages.length,
      finalCount: out.length,
      finalQuestions: out,
    });
  }

  return {
    questions: out,
    passNum,
    totalPasses: session.totalPasses,
    completedPasses: session.completedPasses,
    coveredPages: session.coveredPages,
    stoppedEarly: false,
  };
}

export async function generateQuestionsWithAI(rawPages, { seedTerms = [], mode = 'deep', maxChunkTokens = null, signal, onStatus, onProgress, onActivity } = {}) {
  const { provider } = ensureProviderReady('Enter your Gemini or OpenAI API key in AI Settings first.');
  const pages = normalizePagesInput(rawPages);
  const contentPages = pages.filter((p) => p.text && p.text.trim().length > 0);
  if (contentPages.length === 0) {
    throw new Error('No extractable text was found to send to the AI.');
  }

  const termRegistry = new Map();
  let accumulatedTerms = mergeTerms([], seedTerms);
  const INTER_PASS_DELAY_MS = 4000;
  const throttle = () => (providerNeedsThrottle(provider) ? sleep(INTER_PASS_DELAY_MS, signal) : Promise.resolve());

  const collected = [];
  const getCoveredPages = (list) => Array.from(
    new Set(list.map((q) => Number(q.source_page)).filter((n) => Number.isFinite(n)))
  ).sort((a, b) => a - b);

  const runTier = async (tier, label, pass, totalPasses) => {
    if (signal?.aborted) throw makeAbortError();
    if (onStatus) onStatus(label);

    const probeBasePrompt = tier === 'fast' ? FAST_SINGLE_PASS_PROMPT : TIER_SYSTEM_PROMPTS[tier];
    const probePrompt = formatTierSystemPrompt(probeBasePrompt, trimPromptTerms(accumulatedTerms));
    const budget = getProviderChunkBudget(provider, probePrompt, maxChunkTokens);
    const chunks = planPageChunks(contentPages, budget);
    const out = [];
    for (let i = 0; i < chunks.length; i++) {
      if (signal?.aborted) throw makeAbortError();
      if (onStatus) onStatus(`${label}${chunks.length > 1 ? ` — part ${i + 1} of ${chunks.length}` : ''}…`);
      let qs = [];
      try {
        qs = await runTierPass(tier, chunks[i], termRegistry, trimPromptTerms(accumulatedTerms), pages, {
          onStatus,
          signal,
          onActivity,
          pass,
          chunkIndex: i,
          totalChunks: chunks.length,
        });
      } catch (err) {
        if (err && err.isContextOverflow) {
          console.warn(`Tier ${tier} part ${i + 1} skipped: context overflow`, err);
          continue;
        }
        throw err;
      }
      accumulatedTerms = mergeTerms(accumulatedTerms, collectTargetTerms(qs));
      out.push(...qs);
      collected.push(...qs);
      onProgress?.({
        stage: 'chunk_done',
        pass,
        totalPasses,
        chunkIndex: i,
        totalChunks: chunks.length,
        questionsCount: collected.length,
        coveredPages: getCoveredPages(collected),
      });
      if (chunks.length > 1 && i < chunks.length - 1 && providerNeedsThrottle(provider)) {
        await sleep(INTER_CHUNK_DELAY_MS, signal);
      }
    }
    return out;
  };

  const passes = mode === 'fast'
    ? [{ tier: 'fast', label: 'Fast 1-pass scan — generating questions' }]
    : [
        { tier: 1, label: 'Pass 1 of 3 — scanning top-tier concepts' },
        { tier: 2, label: 'Pass 2 of 3 — scanning bullet-by-bullet detail' },
        { tier: 3, label: 'Pass 3 of 3 — final sweep for missed details' },
      ];
  const totalPasses = passes.length;
  let completedPasses = 0;

  try {
    for (let idx = 0; idx < passes.length; idx++) {
      if (signal?.aborted) throw makeAbortError();
      const pass = idx + 1;
      const { tier, label } = passes[idx];
      onProgress?.({
        stage: 'pass_start',
        pass,
        totalPasses,
        label,
        questionsCount: collected.length,
        coveredPages: getCoveredPages(collected),
      });
      const qs = await runTier(tier, label, pass, totalPasses);
      completedPasses += 1;
      onProgress?.({
        stage: 'pass_done',
        pass,
        totalPasses,
        newCount: qs.length,
        questionsCount: collected.length,
        coveredPages: getCoveredPages(collected),
      });
      if (idx < passes.length - 1) {
        await throttle();
      }
    }
  } catch (err) {
    if (signal?.aborted || err?.isCancelled) {
      if (collected.length > 0) {
        collected.stoppedEarly = true;
        collected.completedPasses = completedPasses;
        return collected;
      }
      throw makeAbortError();
    }
    throw err;
  }

  if (collected.length === 0) {
    throw new Error(
      mode === 'fast'
        ? 'The AI did not return any usable questions. Try a different model or document.'
        : 'The AI did not return any usable questions across all 3 passes. Try a different model or document.'
    );
  }
  collected.stoppedEarly = false;
  collected.completedPasses = totalPasses;
  return collected;
}

const SNIPPET_GEN_PROMPT = `You are a quiz-writing assistant embedded in a document-to-quiz tool. You'll receive a short passage highlighted by the user from a source document, plus the requested question type.

Write ONE self-contained quiz question grounded strictly in that passage.

Rules:
1. Extract "targetTerm" (key term/concept tested) and "answerSnippet" (exact verbatim substring of the passage that states the answer).
2. For "mcq" (fill-in-the-blank or conceptual): 4 unique choices, 1 correct ("correctAnswerIndex").
3. For "true_false": declarative statement, choices ["True", "False"], "correctAnswerIndex" (0 or 1).
4. For "checkbox": "select all that apply" stem, 4+ unique choices, "correctAnswerIndices" array with >=2 correct indices.
5. For "sentence": short-answer/fill-in prompt, "expectedTextAnswers" array of 1-3 accepted exact answers.
6. For "situational": brief realistic scenario based on the passage + 4 unique choices, 1 correct ("correctAnswerIndex").
7. Reply with ONLY a single JSON object (no markdown fences):
{
  "targetTerm": "string",
  "answerSnippet": "string — exact verbatim substring of the passage",
  "questionText": "string",
  "choices": ["string"],
  "correctAnswerIndex": 0,
  "correctAnswerIndices": [0, 1],
  "expectedTextAnswers": ["string"]
}`;

export async function generateQuestionFromSnippet(snippet, variantType = 'mcq', { pageNo = 1, onStatus } = {}) {
  const cleanSnippet = cleanExtractedText(snippet);
  if (!cleanSnippet) throw new Error('Highlight text in the Source Viewer first.');

  const activeProvider = getActiveProvider();
  const isQwen = isLocalSmallQwenModel(activeProvider, getActiveModel(activeProvider));
  if (isQwen && variantType === 'mcq') {
    try {
      const split = await runSplitJudge({
        contentPages: [{ pageNumber: pageNo, text: cleanSnippet }],
        tier: 1,
        registry: new Map(),
        callOpts: { json: true, onStatus },
        isQwenBrowser: activeProvider === 'qwen-browser',
        emitActivity: () => {},
      });
      if (split?.questions?.length > 0) {
        return {
          ...split.questions[0],
          source_snippet: snippet,
          question_snippet: snippet,
        };
      }
    } catch {
      /* fall through to direct snippet prompt */
    }
  }

  const userPrompt = `Requested question type: "${variantType}"
Source passage (page ${pageNo}):
"""
${cleanSnippet}
"""

Generate the question now and return only the JSON object.`;

  const rawText = await callAi(SNIPPET_GEN_PROMPT, userPrompt, { json: true, onStatus });
  const parsed = safeParseAIJson(rawText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('The AI did not return valid JSON.');
  }

  const targetTerm = cleanExtractedText(parsed.targetTerm || '');
  const rawAns = typeof parsed.answerSnippet === 'string' ? parsed.answerSnippet : '';
  const answerSnippet = rawAns && fuzzyIncludes(snippet, rawAns) ? rawAns : targetTerm;
  const questionText = cleanExtractedText(parsed.questionText || '');
  if (!questionText) throw new Error('The AI response was missing questionText.');

  if (variantType === 'true_false') {
    const idx = Number(parsed.correctAnswerIndex) === 1 ? 1 : 0;
    return {
      source_page: pageNo,
      target_term: targetTerm,
      source_snippet: snippet,
      question_snippet: snippet,
      answer_snippet: answerSnippet,
      answer_scope: 'inside',
      answer_page: null,
      tier: 1,
      variant_type: 'true_false',
      stem_style: 'statement',
      question_text: questionText,
      choices: ['True', 'False'],
      correct_answer_index: idx,
      correct_answer_indices: null,
      expected_text_answers: null,
    };
  }

  if (variantType === 'sentence') {
    const expected = Array.isArray(parsed.expectedTextAnswers)
      ? parsed.expectedTextAnswers.map((s) => cleanExtractedText(String(s))).filter(Boolean)
      : [];
    if (!expected.length && (answerSnippet || targetTerm)) expected.push(answerSnippet || targetTerm);
    return {
      source_page: pageNo,
      target_term: targetTerm,
      source_snippet: snippet,
      question_snippet: snippet,
      answer_snippet: answerSnippet,
      answer_scope: 'inside',
      answer_page: null,
      tier: 1,
      variant_type: 'sentence',
      stem_style: 'blank',
      question_text: questionText,
      choices: [],
      correct_answer_index: null,
      correct_answer_indices: null,
      expected_text_answers: expected,
    };
  }

  const choices = Array.isArray(parsed.choices)
    ? parsed.choices.map((c) => cleanExtractedText(String(c ?? ''))).filter(Boolean)
    : [];
  if (choices.length < 2) throw new Error('The AI did not return enough choices.');

  if (variantType === 'checkbox') {
    const indices = Array.isArray(parsed.correctAnswerIndices)
      ? Array.from(new Set(parsed.correctAnswerIndices.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < choices.length)))
      : [0];
    return {
      source_page: pageNo,
      target_term: targetTerm,
      source_snippet: snippet,
      question_snippet: snippet,
      answer_snippet: answerSnippet,
      answer_scope: 'inside',
      answer_page: null,
      tier: 1,
      variant_type: 'checkbox',
      stem_style: 'category',
      question_text: questionText,
      choices,
      correct_answer_index: null,
      correct_answer_indices: indices.length ? indices : [0],
      expected_text_answers: null,
    };
  }

  const idx = Number.isInteger(Number(parsed.correctAnswerIndex))
    && Number(parsed.correctAnswerIndex) >= 0
    && Number(parsed.correctAnswerIndex) < choices.length
    ? Number(parsed.correctAnswerIndex)
    : 0;

  return {
    source_page: pageNo,
    target_term: targetTerm,
    source_snippet: snippet,
    question_snippet: snippet,
    answer_snippet: answerSnippet,
    answer_scope: 'inside',
    answer_page: null,
    tier: 1,
    variant_type: variantType === 'situational' ? 'situational' : 'mcq',
    stem_style: variantType === 'situational' ? 'scenario' : 'blank',
    question_text: questionText,
    choices,
    correct_answer_index: idx,
    correct_answer_indices: null,
    expected_text_answers: null,
  };
}
