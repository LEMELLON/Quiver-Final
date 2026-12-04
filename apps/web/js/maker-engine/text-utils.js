// Ported from online-quiz-maker (text-normalize.js, highlighting.js, snippet-question-generation.js, question-model.js).
// Pure text normalization, 3-pass fuzzy matching, Dice similarity, snippet narrowing, and clamp-prompt derivation.

export function cleanExtractedText(text) {
  if (!text) return '';
  return String(text)
    .replace(/(\w)-\s*\n\s*(\w)/g, '$1$2')
    .replace(/(\w)-\s+(\w)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeWhitespace(str) {
  return String(str || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

export const SNIPPET_PUNCTUATION_RE = /[.,;:!?"'`\u2018\u2019\u201C\u201D()[\]{}\-–—…/\\]/g;

export function stripPunctuationForMatch(str) {
  return String(str || '').replace(SNIPPET_PUNCTUATION_RE, '');
}

export function stripListConjunctionsForMatch(str) {
  return stripPunctuationForMatch(str).replace(/\b(?:and|or)\b/gi, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeTermKey(term) {
  return stripPunctuationForMatch(normalizeWhitespace(term)).toLowerCase();
}

export function lightSingularizeKey(key) {
  const parts = String(key || '').split(' ');
  const last = parts[parts.length - 1] || '';
  if (last.length > 3) {
    if (/[^aeiou]ies$/.test(last)) parts[parts.length - 1] = last.slice(0, -3) + 'y';
    else if (/(?:s|x|z|ch|sh)es$/.test(last)) parts[parts.length - 1] = last.slice(0, -2);
    else if (/[^s]s$/.test(last)) parts[parts.length - 1] = last.slice(0, -1);
  }
  return parts.join(' ');
}

export function normalizeTermKeyLoose(term) {
  return lightSingularizeKey(normalizeTermKey(term));
}

// True if `needle` is present in `haystack` after whitespace normalization,
// punctuation stripping, or list-conjunction ("and"/"or") stripping.
export function fuzzyIncludes(haystack, needle) {
  if (!needle) return false;
  const normHaystack = normalizeWhitespace(haystack);
  const normNeedle = normalizeWhitespace(needle);
  if (!normHaystack || !normNeedle) return false;
  if (normHaystack.includes(normNeedle)) return true;

  const lowerHaystack = normHaystack.toLowerCase();
  const lowerNeedle = normNeedle.toLowerCase();
  if (lowerHaystack.includes(lowerNeedle)) return true;

  const strippedNeedle = stripPunctuationForMatch(lowerNeedle);
  if (strippedNeedle && stripPunctuationForMatch(lowerHaystack).includes(strippedNeedle)) return true;

  const listNeedle = stripListConjunctionsForMatch(lowerNeedle);
  if (!listNeedle) return false;
  return stripListConjunctionsForMatch(lowerHaystack).includes(listNeedle);
}

// Sørensen-Dice bigram similarity (0 to 1)
export function calculateSimilarity(str1, str2) {
  const s1 = String(str1 || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const s2 = String(str2 || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const getBigrams = (s) => {
    const bg = [];
    for (let i = 0; i < s.length - 1; i++) bg.push(s.slice(i, i + 2));
    return bg;
  };
  const bg1 = getBigrams(s1);
  const bg2 = getBigrams(s2);
  let matches = 0;

  const bg2Temp = [...bg2];
  for (const b of bg1) {
    const index = bg2Temp.indexOf(b);
    if (index !== -1) {
      matches++;
      bg2Temp.splice(index, 1);
    }
  }
  return (2.0 * matches) / (bg1.length + bg2.length);
}

const SNIPPET_UNIT_SPLIT_RE = /(?<=[.!?])(?<!\b(?:e\.g|i\.e|vs|cf|Dr|Mr|Mrs|Ms|Prof|Fig|No|approx)\.)(?<!\b[A-Z]\.)\s+|\s+(?=(?:[•▪●◦‣∙]|\d{1,2}[.)])\s)/;
const SNIPPET_BARE_MARKER_RE = /^(?:[•▪●◦‣∙]|\d{1,2}[.)])$/;
const SNIPPET_LEADING_MARKER_RE = /^(?:[•▪●◦‣∙]|\d{1,2}[.)])\s+/;

export function splitSnippetUnits(normalized) {
  const parts = String(normalized || '').split(SNIPPET_UNIT_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
  const units = [];
  for (let i = 0; i < parts.length; i++) {
    let unit = parts[i];
    if (SNIPPET_BARE_MARKER_RE.test(unit)) {
      if (i + 1 >= parts.length) continue;
      i += 1;
      unit = unit + ' ' + parts[i];
    }
    units.push(unit);
  }
  return units;
}

export function narrowQuestionSnippet(rawSnippet, { questionText = '', answerSnippet = '', targetTerm = '' } = {}) {
  const normalizedRaw = normalizeWhitespace(rawSnippet);
  if (!normalizedRaw) return { snippet: normalizedRaw, narrowed: false };

  const units = splitSnippetUnits(normalizedRaw);
  if (units.length <= 1) return { snippet: normalizedRaw, narrowed: false };

  const answer = normalizeWhitespace(answerSnippet);
  const fill = answer || normalizeWhitespace(targetTerm);
  const comparison = normalizeWhitespace(questionText).replace(/_{2,}/g, fill) || fill;

  let candidates = answer ? units.filter((u) => fuzzyIncludes(u, answer)) : [];
  const answerDecided = candidates.length > 0;
  if (!answerDecided) candidates = units;

  let best = null;
  let bestScore = -1;
  for (const unit of candidates) {
    const score = calculateSimilarity(unit, comparison);
    if (score > bestScore) {
      best = unit;
      bestScore = score;
    }
  }
  if (!best || (!answerDecided && bestScore <= 0)) return { snippet: normalizedRaw, narrowed: false };

  const stripped = best.replace(SNIPPET_LEADING_MARKER_RE, '').trim();
  const snippet = stripped || best;
  if (!snippet || !fuzzyIncludes(rawSnippet, snippet)) return { snippet: normalizedRaw, narrowed: false };
  return { snippet, narrowed: snippet !== normalizedRaw };
}

export function toClampPrompt(sentence, term) {
  const cleanSentence = String(sentence || '').trim();
  if (!cleanSentence) return '';
  const cleanTerm = String(term || '').trim();
  if (!cleanTerm) return cleanSentence;
  const escapedTerm = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const leadingTermPattern = new RegExp('^(?:the|an?)\\s+' + escapedTerm + '\\b\\s*|^' + escapedTerm + '\\b\\s*', 'i');
  const match = cleanSentence.match(leadingTermPattern);
  if (match) {
    return '___ ' + cleanSentence.slice(match[0].length);
  }
  return '___ ' + cleanSentence;
}
