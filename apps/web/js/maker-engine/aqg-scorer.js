// Adaptive AQG candidate scorer: ~28 cheap features + logistic regression (weights trained offline).
import nlp from '../vendor/compromise.mjs';
import { AQG_WEIGHTS } from './aqg-weights.js';

export const FEATURE_NAMES = [
  'ind_definition', 'ind_cloze', 'ind_heading_bullet', 'ind_nested_3level', 'ind_wh_facet',
  'ind_acronym', 'ind_causal', 'ind_passive', 'ind_enumeration',
  'stemWords', 'ansWords', 'stemLenBucket', 'ansLenRatio', 'hasMarkdownToken', 'endsWithColon',
  'endsWithTerminalPunct', 'startsWithPronoun', 'hasOcrNoiseHint', 'docTopicMatch', 'hasPeerTerms',
  'stemHasVerb', 'stemHasNoun', 'ansIsProperOrNoun', 'hasChapterRef', 'resolvedFromTopic',
  'blankCount', 'ansHasDigit', 'stemHasLeak',
];

const PRONOUN_RE = /^(this|that|these|those|it|they|he|she|its|their|such|which)\b/i;
const OCR_RE = /[^ -~\s]|\b[bcdfghjklmnpqrstvwxz]{5,}\b|(.)\1{3,}|\b\w\s\w\s\w\b|[|~^]{2,}/i;
const CHAPTER_RE = /\b(chapter|section|fig(?:ure)?\.?|table|slide|page|lesson)\s*\d+/i;
const words = (s) => (String(s || '').toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) || []);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** @returns {Record<string, number>} feature vector keyed by FEATURE_NAMES */
export function extractCandidateFeatures(cand, docTopicSet) {
  const stem = String(cand?.draft_stem ?? cand?.stem ?? '');
  const ans = String(cand?.correct_answer ?? cand?.answer ?? '');
  const ind = String(cand?.indicator ?? '');
  const sw = words(stem);
  const aw = words(ans);
  const f = {};
  for (const n of FEATURE_NAMES.slice(0, 9)) f[n] = ind === n.slice(4) ? 1 : 0;
  if (ind === 'nested_parent_child') f.ind_nested_3level = 1;
  f.stemWords = clamp(sw.length, 0, 60) / 20;
  f.ansWords = clamp(aw.length, 0, 15) / 5;
  f.stemLenBucket = sw.length < 5 ? 1 : 0;
  f.ansLenRatio = clamp(aw.length / Math.max(1, sw.length), 0, 2);
  f.hasMarkdownToken = /(^|\s)#{1,6}\s|\*\*|^\s*[-*]\s/m.test(stem + ' ' + ans) ? 1 : 0;
  f.endsWithColon = /:\s*$/.test(stem) ? 1 : 0;
  f.endsWithTerminalPunct = /[.?!]["')\]]?\s*$/.test(stem) ? 1 : 0;
  f.startsWithPronoun = PRONOUN_RE.test(stem.replace(/^[_\s]+/, '').trim()) ? 1 : 0;
  f.hasOcrNoiseHint = OCR_RE.test(stem + ' ' + ans) ? 1 : 0;
  const topic = docTopicSet instanceof Set ? docTopicSet : new Set(docTopicSet || []);
  let m = 0;
  for (const w of aw) if (topic.has(w)) m++;
  f.docTopicMatch = aw.length ? m / aw.length : 0;
  const peers = cand?.peer_terms;
  f.hasPeerTerms = Array.isArray(peers) ? (peers.length ? 1 : 0) : peers ? 1 : 0;
  let hasVerb = 0, hasNoun = 0, ansNoun = 0;
  try {
    const d = nlp(stem.replace(/_{2,}/g, ' something '));
    hasVerb = d.has('#Verb') ? 1 : 0;
    hasNoun = d.has('#Noun') ? 1 : 0;
    if (ans) ansNoun = nlp(ans).has('#Noun') || /^[A-Z]/.test(ans) ? 1 : 0;
  } catch { /* nlp failure -> zeros */ }
  f.stemHasVerb = hasVerb;
  f.stemHasNoun = hasNoun;
  f.ansIsProperOrNoun = ansNoun;
  f.hasChapterRef = CHAPTER_RE.test(stem) ? 1 : 0;
  f.resolvedFromTopic = cand?.resolved_from_topic || cand?.resolvedFromTopic ? 1 : 0;
  f.blankCount = clamp((stem.match(/_{2,}/g) || []).length, 0, 3);
  f.ansHasDigit = /\d/.test(ans) ? 1 : 0;
  const sset = new Set(sw);
  f.stemHasLeak = aw.length && aw.every((w) => sset.has(w)) ? 1 : 0;
  return f;
}

export function scoreWithAdaptiveWeights(cand, docTopicSet, weights = AQG_WEIGHTS) {
  const f = extractCandidateFeatures(cand, docTopicSet);
  let z = weights.bias || 0;
  const w = weights.w || weights;
  for (const n of FEATURE_NAMES) z += (w[n] || 0) * f[n];
  return Math.round(100 / (1 + Math.exp(-z)) * 10) / 10;
}
