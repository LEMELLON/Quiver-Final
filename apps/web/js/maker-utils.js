// Pure helpers for Quiver Quiz Maker Studio (testable without DOM or Supabase).

export const TIER_META = {
  1: { label: 'Tier 1 · Essential', short: 'T1 · Essential', badgeClass: 'badge-amber' },
  2: { label: 'Tier 2 · Detail', short: 'T2 · Detail', badgeClass: 'badge-cyan' },
  3: { label: 'Tier 3 · Minor', short: 'T3 · Minor', badgeClass: 'badge-mute' },
};

export const VERIFY_META = {
  verified: { label: 'Verified', badgeClass: 'badge-success' },
  unverified: { label: 'Unverified', badgeClass: 'badge-danger' },
  unclassified: { label: 'Unclassified', badgeClass: 'badge-mute' },
};

export const TYPE_SHORT = {
  mcq: 'MCQ',
  true_false: 'T/F',
  checkbox: 'CHK',
  sentence: 'TXT',
  situational: 'SIT',
};

export function getSourceExt(source) {
  if (!source) return '';
  const name = String(source.filename || '').toLowerCase();
  const mime = String(source.mime_type || '').toLowerCase();
  if (name.endsWith('.pdf') || mime.includes('pdf')) return 'pdf';
  if (name.endsWith('.pptx') || mime.includes('presentation')) return 'pptx';
  if (name.endsWith('.docx') || mime.includes('wordprocessingml')) return 'docx';
  if (name.endsWith('.md') || name.endsWith('.markdown') || mime.includes('markdown')) return 'md';
  if (/\.(png|jpe?g|webp|gif|svg)$/.test(name) || mime.startsWith('image/')) return 'image';
  return 'txt';
}

export function normalizeSpace(str) {
  return String(str || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

export function stripPunctuation(str) {
  return normalizeSpace(str)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripListConjunctions(str) {
  return stripPunctuation(str).replace(/\b(?:and|or)\b/gi, ' ').replace(/\s+/g, ' ').trim();
}

export function fuzzyIncludes(haystack, needle) {
  const h = normalizeSpace(haystack).toLowerCase();
  const n = normalizeSpace(needle).toLowerCase();
  if (!h || !n) return false;
  if (h.includes(n)) return true;
  const hp = stripPunctuation(haystack);
  const np = stripPunctuation(needle);
  if (hp && np && hp.includes(np)) return true;
  const hl = stripListConjunctions(haystack);
  const nl = stripListConjunctions(needle);
  return Boolean(hl && nl && hl.includes(nl));
}

/**
 * Returns which snippet fields are required for a given question variant type.
 */
export function getRequiredSnippetsForType(variantType) {
  switch (variantType) {
    case 'true_false':
      return { source: true, question: true, answer: false };
    case 'situational':
      return { source: true, question: false, answer: false };
    default:
      return { source: true, question: true, answer: true };
  }
}

/**
 * Automatically computes verification_status from snippet presence, document match,
 * and containment (question_snippet & answer_snippet inside source_snippet).
 * When answer_scope === 'outside', the answer lives on another page of the same source.
 */
export function computeDataClassification(q, pageText = '') {
  const req = getRequiredSnippetsForType(q?.defaultVariant?.variant_type || q?.variant_type || 'mcq');
  const src = normalizeSpace(q?.source_snippet);
  const qsn = normalizeSpace(q?.question_snippet);
  const ans = normalizeSpace(q?.answer_snippet);
  if ((req.source && !src) || (req.question && !qsn) || (req.answer && !ans)) {
    return 'unclassified';
  }

  const isOutside = q?.answer_scope === 'outside';
  const qContained = !req.question || fuzzyIncludes(src, qsn);
  const aContained = !req.answer || isOutside || fuzzyIncludes(src, ans);
  if (!qContained || !aContained) return 'unverified';

  if (pageText && normalizeSpace(pageText).length > 0) {
    const srcFound = !req.source || fuzzyIncludes(pageText, src);
    const qFound = !req.question || fuzzyIncludes(pageText, qsn);
    const aFound = !req.answer || isOutside || fuzzyIncludes(pageText, ans);
    if (!srcFound || !qFound || !aFound) return 'unverified';
  }
  return 'verified';
}

export function deriveTargetTerm(answerSnippet) {
  return normalizeSpace(answerSnippet)
    .replace(/^[.,;:!?"'()[\]]+|[.,;:!?"'()[\]]+$/g, '')
    .trim();
}

export function deriveBlankStem(questionSnippet, answerSnippet) {
  const qsn = normalizeSpace(questionSnippet);
  const ans = deriveTargetTerm(answerSnippet);
  if (!qsn || !ans) return '';
  const idx = qsn.indexOf(ans);
  if (idx !== -1) {
    return `${qsn.slice(0, idx)}___${qsn.slice(idx + ans.length)}`;
  }
  const lowerIdx = qsn.toLowerCase().indexOf(ans.toLowerCase());
  if (lowerIdx !== -1) {
    return `${qsn.slice(0, lowerIdx)}___${qsn.slice(lowerIdx + ans.length)}`;
  }
  return '';
}

function normTermKey(str) {
  return stripPunctuation(str);
}

/**
 * Computes Dice bigram similarity in [0, 1] between two strings after punctuation stripping.
 */
export function diceBigramSimilarity(a, b) {
  const na = normTermKey(a);
  const nb = normTermKey(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return 0;

  const bigramsA = new Map();
  for (let i = 0; i < na.length - 1; i++) {
    const bg = na.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < nb.length - 1; i++) {
    const bg = nb.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      intersection++;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (na.length - 1 + (nb.length - 1));
}

/**
 * Two-tier duplicate detection tracking first-seen primaries:
 * - Confirmed (`severity: 'confirmed'`):
 *   1. Exact same normalized question_snippet (fallback source_snippet), min 20 chars,
 *      on the same source_id + source_page (unless extension).
 *   2. Identical normalized question_text (min 15 chars) AND same normalized target_term.
 * - Suspected (`severity: 'suspected'`), excluding extensions:
 *   1. Same normalized target_term (min 2 chars) on a different passage.
 *   2. Stem similarity >= 0.75 (Dice bigram, min 20 chars) against earlier non-extension questions.
 *
 * Flags the duplicate question `q.id` with `{ reason, matchId: primary.id, severity }`.
 */
export function computeDuplicateMap(questions = [], options = {}) {
  const { dismissedIds = null, extensionIds = null } = options || {};
  const dismissed = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds || []);
  const extensions = extensionIds instanceof Set ? extensionIds : new Set(extensionIds || []);

  const map = new Map();
  const byPassage = new Map();
  const byStemAndTerm = new Map();
  const byTerm = new Map();
  const earlierStems = [];

  for (const q of questions) {
    if (!q || !q.id || dismissed.has(q.id)) continue;

    const isExtension = q.definition_type === 'extension' || extensions.has(q.id);
    const normTerm = normTermKey(q.target_term);
    const normPassage = normTermKey(q.question_snippet || q.source_snippet);
    const rawStem = q.question_text ?? q.defaultVariant?.question_text ?? '';
    const normStem = normTermKey(rawStem);

    // Tier 1 (Confirmed): exact same passage on same source_id + source_page
    if (!isExtension && normPassage.length >= 20 && q.source_id) {
      const passageKey = `${q.source_id}:${q.source_page || 1}:${normPassage}`;
      if (byPassage.has(passageKey)) {
        const primary = byPassage.get(passageKey);
        map.set(q.id, {
          reason: 'Same source passage',
          matchId: primary.id,
          severity: 'confirmed',
        });
      } else {
        byPassage.set(passageKey, q);
      }
    }

    // Tier 1 (Confirmed): identical normalized question_text (>=15 chars) AND same target_term
    if (normStem.length >= 15 && normTerm.length >= 2) {
      const stemTermKey = `${normTerm}::${normStem}`;
      if (byStemAndTerm.has(stemTermKey)) {
        const primary = byStemAndTerm.get(stemTermKey);
        if (!map.has(q.id)) {
          map.set(q.id, {
            reason: 'Identical stem & target term',
            matchId: primary.id,
            severity: 'confirmed',
          });
        }
      } else {
        byStemAndTerm.set(stemTermKey, q);
      }
    }

    // Tier 2 (Suspected): excluded for extension questions
    if (!isExtension) {
      if (normTerm.length >= 2) {
        if (byTerm.has(normTerm)) {
          const primary = byTerm.get(normTerm);
          if (!map.has(q.id)) {
            map.set(q.id, {
              reason: 'Same target term',
              matchId: primary.id,
              severity: 'suspected',
            });
          }
        } else {
          byTerm.set(normTerm, q);
        }
      }

      if (normStem.length >= 20) {
        if (!map.has(q.id)) {
          for (const prev of earlierStems) {
            if (diceBigramSimilarity(normStem, prev.normStem) >= 0.75) {
              map.set(q.id, {
                reason: 'Similar question stem',
                matchId: prev.q.id,
                severity: 'suspected',
              });
              break;
            }
          }
        }
        earlierStems.push({ q, normStem });
      }
    }
  }

  return map;
}

export function validateQuestionForSave(q) {
  if (!q || !q.defaultVariant) return { ok: false, reason: 'Missing question data.' };
  const v = q.defaultVariant;
  const key = q.answerKey || {};
  const vType = v.variant_type || 'mcq';
  const stem = normalizeSpace(v.question_text);
  if (!stem) return { ok: false, reason: 'Question stem cannot be empty.' };

  if (vType === 'true_false') {
    if (key.correct_answer_index !== 0 && key.correct_answer_index !== 1) {
      return { ok: false, reason: 'Select True or False as the correct answer.' };
    }
    return { ok: true };
  }

  if (vType === 'sentence') {
    const expected = Array.isArray(key.expected_text_answers)
      ? key.expected_text_answers.map((s) => normalizeSpace(s)).filter(Boolean)
      : [];
    if (!expected.length) return { ok: false, reason: 'Add at least one expected answer.' };
    return { ok: true };
  }

  const choices = Array.isArray(v.choices) ? v.choices : [];
  const nonEmptyCount = choices.filter((c) => normalizeSpace(c).length > 0).length;
  if (nonEmptyCount < 2) {
    return { ok: false, reason: 'Provide at least 2 non-empty choices.' };
  }

  if (vType === 'checkbox') {
    const indices = Array.isArray(key.correct_answer_indices) ? key.correct_answer_indices : [];
    const valid = indices.filter((i) => Number.isInteger(i) && i >= 0 && i < choices.length && normalizeSpace(choices[i]).length > 0);
    if (!valid.length) return { ok: false, reason: 'Check at least one non-empty correct choice.' };
    return { ok: true };
  }

  const idx = key.correct_answer_index;
  if (!Number.isInteger(idx) || idx < 0 || idx >= choices.length || !normalizeSpace(choices[idx])) {
    return { ok: false, reason: 'Select a non-empty correct answer choice.' };
  }
  return { ok: true };
}
