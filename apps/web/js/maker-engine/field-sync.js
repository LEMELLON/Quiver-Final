// Ported from online-quiz-maker (field-sync.js), adapted for Quiver-Final's question shape.
// Keeps target_term <- answer_snippet and clamp stem <- question_snippet + answer_snippet in sync.

import { cleanExtractedText, normalizeWhitespace } from './text-utils.js';

const PAIRS = ['term', 'question'];
const BLANK = '___';
const KEY_SEP = '\u0001';

const TERM_LEADING_TRIM_RE = /^[\s"'`\u2018\u2019\u201C\u201D]+/;
const TERM_TRAILING_TRIM_RE = /[\s"'`\u2018\u2019\u201C\u201D.,;:]+$/;

function trimTermEdges(s) {
  return s.replace(TERM_LEADING_TRIM_RE, '').replace(TERM_TRAILING_TRIM_RE, '');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getActiveVariant(q) {
  return (Array.isArray(q?.variants) && q.variants[q.activeVariantIndex ?? 0]) || q?.defaultVariant || null;
}

export function isClampLike(q) {
  const v = getActiveVariant(q);
  return Boolean(v && v.variant_type === 'mcq' && v.stem_style !== 'rephrased');
}

export function deriveTargetTerm(q) {
  const raw = q?.answer_snippet;
  if (!raw || !raw.trim()) return null;
  const term = trimTermEdges(cleanExtractedText(raw));
  return term || null;
}

function deriveQuestionInfo(q) {
  const questionSnippet = normalizeWhitespace(q?.question_snippet);
  const answerSnippet = normalizeWhitespace(q?.answer_snippet);
  if (!questionSnippet) return { text: null, reason: 'no-question-snippet' };
  if (!answerSnippet) return { text: null, reason: 'no-answer-snippet' };
  if (q?.answer_scope === 'outside') return { text: null, reason: 'answer-outside' };

  let index = questionSnippet.indexOf(answerSnippet);
  let length = answerSnippet.length;
  if (index === -1) {
    const m = new RegExp(escapeRegExp(answerSnippet), 'i').exec(questionSnippet);
    if (!m) return { text: null, reason: 'answer-not-in-question' };
    index = m.index;
    length = m[0].length;
  }
  return {
    text: questionSnippet.slice(0, index) + BLANK + questionSnippet.slice(index + length),
  };
}

export function deriveClampQuestionText(q) {
  return deriveQuestionInfo(q).text;
}

function deriveFor(q, pair) {
  return pair === 'term' ? deriveTargetTerm(q) : deriveClampQuestionText(q);
}

export function getUnderivableReason(q, pair) {
  if (pair === 'term') return deriveTargetTerm(q) === null ? 'there is no answer snippet' : '';
  const info = deriveQuestionInfo(q);
  if (info.text !== null) return '';
  switch (info.reason) {
    case 'no-question-snippet': return 'there is no question snippet';
    case 'no-answer-snippet': return 'there is no answer snippet';
    case 'answer-outside': return 'the answer is outside the source';
    default: return 'the answer isn’t inside the question snippet';
  }
}

function currentKeys(q, pair) {
  if (pair === 'term') {
    return { snippet: normalizeWhitespace(q.answer_snippet), field: normalizeWhitespace(q.target_term) };
  }
  return {
    snippet: normalizeWhitespace(q.question_snippet) + KEY_SEP + normalizeWhitespace(q.answer_snippet),
    field: isClampLike(q) ? normalizeWhitespace(getActiveVariant(q).question_text) : '',
  };
}

function hasValidBaseline(q) {
  const b = q && q.syncBaseline;
  return Boolean(b && PAIRS.every((p) => b[p] && typeof b[p].snippet === 'string' && typeof b[p].field === 'string'));
}

export function initFieldSyncBaseline(q) {
  if (!q) return;
  q.syncBaseline = {
    term: currentKeys(q, 'term'),
    question: currentKeys(q, 'question'),
  };
}

function resetPairBaseline(q, pair) {
  if (!hasValidBaseline(q)) {
    initFieldSyncBaseline(q);
    return;
  }
  q.syncBaseline[pair] = currentKeys(q, pair);
}

export function getFieldSyncState(q, pair) {
  if (!q) return { state: 'none', derived: null };
  if (!hasValidBaseline(q)) initFieldSyncBaseline(q);
  if (pair === 'question' && !isClampLike(q)) return { state: 'none', derived: null };

  const derived = deriveFor(q, pair);
  const base = q.syncBaseline[pair];
  const cur = currentKeys(q, pair);

  if (cur.snippet === base.snippet && cur.field === base.field) return { state: 'synced', derived };
  if (derived !== null && normalizeWhitespace(derived) === cur.field) return { state: 'synced', derived };
  return { state: derived !== null ? 'desynced' : 'underivable', derived };
}

function writeField(q, pair, value) {
  if (pair === 'term') {
    q.target_term = value;
    return;
  }
  if (isClampLike(q)) getActiveVariant(q).question_text = value;
}

export function reconcileFieldSync(q) {
  const result = { termChanged: false, questionChanged: false };
  if (!q) return result;
  if (!hasValidBaseline(q)) {
    initFieldSyncBaseline(q);
    return result;
  }

  for (const pair of PAIRS) {
    if (pair === 'question' && !isClampLike(q)) continue;
    const base = q.syncBaseline[pair];
    const cur = currentKeys(q, pair);
    if (cur.snippet === base.snippet) continue;
    if (cur.field !== base.field) continue;
    const derived = deriveFor(q, pair);
    if (derived === null) continue;

    const before = pair === 'term' ? q.target_term : getActiveVariant(q).question_text;
    writeField(q, pair, derived);
    resetPairBaseline(q, pair);
    if (before !== derived) {
      if (pair === 'term') result.termChanged = true;
      else result.questionChanged = true;
    }
  }
  return result;
}

export function applyFieldSync(q, pair) {
  if (!q || (pair === 'question' && !isClampLike(q))) return false;
  const derived = deriveFor(q, pair);
  if (derived === null) return false;

  const before = pair === 'term' ? q.target_term : getActiveVariant(q).question_text;
  writeField(q, pair, derived);
  resetPairBaseline(q, pair);
  return before !== derived;
}

export function keepFieldAsIs(q, pair) {
  if (!q) return;
  resetPairBaseline(q, pair);
}

const LIST_MARKER_RE = /^(?:[-*]|\d+[.)]|[a-zA-Z]\))\s+/;

export function parseAnswerListItems(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const parts = raw.split(/\r?\n|;|•/);
  const seen = new Set();
  const items = [];
  for (const part of parts) {
    const stripped = part.trim().replace(LIST_MARKER_RE, '');
    const cleaned = cleanExtractedText(stripped);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      items.push(cleaned);
    }
  }
  return items;
}

const isBlankStem = (s) => !s || !s.trim() || s.trim() === '___';
const choicesAllBlank = (arr) => !Array.isArray(arr) || arr.every((c) => !String(c || '').trim());

export function inferManualQuestionFields(q, { force = false } = {}) {
  const v = getActiveVariant(q);
  const key = q?.answerKey;
  if (!v || !key) return { changed: false };

  const vType = v?.variant_type || 'mcq';
  const prevText = v.question_text;
  const prevChoices = JSON.stringify(v.choices);
  const prevIdx = key.correct_answer_index;
  const prevIndices = JSON.stringify(key.correct_answer_indices);
  const prevExpected = JSON.stringify(key.expected_text_answers);

  if (vType === 'checkbox') {
    const items = parseAnswerListItems(q.answer_snippet);
    if (items.length >= 1 && (force || choicesAllBlank(v.choices))) {
      v.choices = items;
      key.correct_answer_indices = items.map((_, i) => i);
      key.correct_answer_index = null;
    }
    if ((force || isBlankStem(v.question_text)) && q.question_snippet?.trim()) {
      const cleanedQ = cleanExtractedText(q.question_snippet);
      v.question_text = cleanedQ.endsWith('?')
        ? cleanedQ
        : `Which of the following are ${cleanedQ.replace(/[:.\s]+$/, '')}? (Select all that apply)`;
    }
  } else if (vType === 'mcq') {
    if ((force || isBlankStem(v.question_text)) && q.question_snippet?.trim()) {
      const clamp = deriveClampQuestionText(q);
      v.question_text = (clamp && clamp !== '___')
        ? clamp
        : `What is ${cleanExtractedText(q.question_snippet).replace(/[:.\s]+$/, '')}?`;
    }
    if (q.answer_snippet?.trim() && (force || choicesAllBlank(v.choices))) {
      v.choices = [cleanExtractedText(q.answer_snippet), '', '', ''];
      key.correct_answer_index = 0;
      key.correct_answer_indices = null;
    }
  } else if (vType === 'sentence') {
    if ((force || isBlankStem(v.question_text)) && q.question_snippet?.trim()) {
      const clamp = deriveClampQuestionText(q);
      v.question_text = clamp || cleanExtractedText(q.question_snippet);
    }
    if (q.answer_snippet?.trim() && (force || !key.expected_text_answers?.length)) {
      key.expected_text_answers = parseAnswerListItems(q.answer_snippet);
    }
  } else if (vType === 'true_false') {
    if (force || isBlankStem(v.question_text)) {
      v.question_text = cleanExtractedText(q.question_snippet || q.source_snippet || '');
    }
    v.choices = ['True', 'False'];
    if (key.correct_answer_index == null) {
      key.correct_answer_index = 0;
    }
  } else if (vType === 'situational') {
    if (force || isBlankStem(v.question_text)) {
      v.question_text = cleanExtractedText(q.source_snippet || q.question_snippet || '');
    }
  }

  const changed = (
    v.question_text !== prevText
    || JSON.stringify(v.choices) !== prevChoices
    || key.correct_answer_index !== prevIdx
    || JSON.stringify(key.correct_answer_indices) !== prevIndices
    || JSON.stringify(key.expected_text_answers) !== prevExpected
  );
  return { changed };
}
