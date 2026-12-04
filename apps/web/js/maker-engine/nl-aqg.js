// Deterministic Cross-Page Nested Subject-Hierarchy AQG (Stage 1, Zero AI).
// Overgenerate-and-Rank architecture: preserves document hierarchy (Outline + Prose),
// resolves paragraph main subjects + nested local subjects + cross-page continuations,
// and emits strictly grounded MCQ candidates before Stage-2 Qwen judging.

import { fixExtractedText, isOcrGibberishLine } from '../text-fixer.js';
import { deriveBlankStem, deriveTargetTerm, normalizeSpace } from '../maker-utils.js';
import { extractWhFacetCandidates } from './wh-facet-aqg.js';
import { scoreWithAdaptiveWeights } from './aqg-scorer.js';
import nlp from '../vendor/compromise.mjs';

const BOILERPLATE_LINE_RE = /^(?:Copyright\s*(?:©|\(c\)).*|Slide\s+\d+(?:\s*[-–]\s*\d+)?|Page\s+\d+(?:\s+of\s+\d+)?|Presented\s+by:.*|Prepared\s+by:.*|Date:.*|CHAPTER\s+\d+.*|Summary|30\.\d+\s+Summary|Agenda|Outline|References|Learning\s+Objectives|Course\s+Learning\s+Outcomes|Course\s+Description|Grading\s+System|Suggested\s+Grading\s+System|Course\s+Policies|Course\s+Outline|Course\s+Component\s+Specification|Laboratory\s*\/\s*Output|Topics|ORIENTATION|MODEL\s+BASICS|FINALS\s+PREPARATION|DEFINITION|CHATGPT\s+EXAMPLE|REAL\s+LIFE(?:\s*·.*)?|LIVE\s+ACTIVITY(?:\s*·.*)?|TAKEAWAY|MACHINE\s+PROBLEM|LAB\s+EXERCISE|PRACTICE|CLASS\s+CHECK|CLASS\s+CHALLENGE|YOU\s+TO\s+CHATGPT|STUDENT\s+TO\s+CHATGPT|WEAK\s+PROMPT|BETTER\s+CONTEXT|POSSIBLE\s+REPLY|THANK\s+YOU|GUIDE\s+QUESTIONS|SUBMIT|Review\s+Terms|Chapter\s+Outline|Table\s+of\s+Contents|Contents|Bibliography|Suggested\s+Readings?|Further\s+Readings?|Key\s+Terms|Exercises|Practice\s+(?:Exercises|Problems|Questions)|Week\s+\d+\s*[-–]\s*(?:[^\n.]|\.[A-Z]){0,95})$/i;
const FIGURE_TABLE_RE = /^(?:Figure|Fig\.|Table)\s+\d+(?:\.\d+)?\b/i;
const CONTD_SUFFIX_RE = /\s*\((?:cont['’]?d\.?|continued)\)\s*$/i;
const ENUM_HEADING_RE = /\b(types|measures|components|examples|principles|controls|layers|steps|categories|methods|threats|risks|techniques|issues|challenges|levels|privileges)\b/i;
const SKIP_COLON_PREFIX_RE = /^(?:note|example|tip|warning|slide|page|chapter|section|figure|table|http|https|ftp|presented\s+by|prepared\s+by|date|step\s+\d+|output|input)$/i;
const BULLET_LINE_RE = /^(?:-\s+|\d+[.)]\s+|[a-z]\)\s+)/i;
const PRONOUN_SUBJ_RE = /^(?:it|this|that|these|those|they|we|you|he|she)$/i;
const DEMO_NP_RE = /^(?:this|that|these|those|such)\s+([a-z][a-z\s-]{2,35})$/i;
const DISCOURSE_FRAME_RE = /^(?:However|Moreover|Furthermore|In addition|Specifically|For example|In contrast|Also|Therefore|Thus|Typically|Generally|Note that|In [^,]{2,40}|Unlike [^,]{2,40}),\s+/i;

const COMMON_GLOSS_WORDS = new Set([
  'village', 'villages', 'town', 'towns', 'city', 'cities', 'court', 'high court',
  'table', 'tables', 'row', 'rows', 'column', 'columns', 'group', 'class', 'rule',
  'law', 'leader', 'ruler', 'people', 'place', 'area', 'way', 'type', 'part',
  'step', 'list', 'copy', 'system', 'method', 'process',
]);

const PARTICIPLE_SKIP_WORDS = new Set([
  'surrounding', 'including', 'following', 'using', 'during', 'making', 'creating',
  'having', 'being', 'containing', 'requiring', 'according', 'regarding',
]);

const SUBJECTLESS_VERB_RE = /^(?:Used\s+to|Designed\s+to|Intended\s+to|Required\s+to|Applied\s+to|Employed\s+to|Handled\s+by|Recorded\s+in|Created\s+by|Granted\s+by|Defined\s+by|Must\s+\w+|Can\s+\w+|Reviewing|Ensuring|Classifying|Checking|Verifying|Protecting|Granting|Preventing|Controlling|Managing|Allowing|Enforcing|Providing|Provides?|Grants?|Enforces?|Prevents?|Protects?|Allows?|Improves?|Restricts?|Classif(?:y|ies)|Implements?|Uses?|Creates?|Generates?|Extracts?|Ensures?|Requires?|Contains?|Validates?|Controls?|Manages?|Enables?|Produces?|Stores?|Changes?|Adds?|Removes?|Maintains?|Supports?)\b/i;

// Optional modal between subject and verb so "Owner can grant ..." captures "Owner", not "Owner can"
const MODAL_WORD_RE = /\b(?:can|may|must|will|should|could|would|might)\b/i;
const GENERIC_LABEL_RE = /^(?:Rule\s+\d+|Examples?|Weeks?\s+\d+|Notes?|Questions?|Step\s+\d+|Lesson\s+\d+|Figure\s+\d+|Table\s+\d+|Objectives?|Overview|Summary|Programming\s+Language)$/i;
const GENERIC_PARENT_RE = /^(?:Introduction|Overview|Summary|Rule\s+\d+|Design\s+issues|Examples?|Objectives?)$/i;
const LEAF_BAD_START_RE = /^(?:and|or|but|easier|faster|more|less|no|not|this|these|those)\b/i;
/** nested_3level / nested_parent_child parents ending in a verb are clause fragments ("Data Warehouse processing involves"). */
export const VERB_ENDING_PARENT_RE = /\b(?:involves|includes|uses|are|is|has|have|was|were|contains|provides)$/i;
const TIER_D_BAD_START_RE = /^(?:which|that|while|although|because|since|if|when|there|here|it|this|these|those|such|the\s+following)\b/i;
const BAD_SUBJECT_START_RE = /^(?:there|here|if\s+there|it|they|he|she|we|you|this|these|that|those|such|without|in\s+some|in\s+many|in\s+most|a\s+second|a\s+third|another|some|many|most|the\s+above|the\s+following|the\s+exact|the\s+same)\b/i;
const BAD_SUBJECT_END_RE = /\b(?:a|an|the|good|bad|new|old|exact|same|related|following|of|in|to|for|with|by|from|on|at)$/i;
const TEXTBOOK_FOOTER_RE = /\b\d+(?:st|nd|rd|th)\s+Edition\b|\b(?:Silberschatz|Korth|Sudarshan|Elmasri|Navathe)\b|\bDatabase\s+System\s+Concepts\b/i;
const ACTIVITY_PROMPT_RE = /^(?:Activity|Assignment|Group\s+Task|Poem\s+Writing|Seatwork|Quiz|Homework|Reflection)\b/i;
/** Figure/table captions and numbered TOC items ("1 Purpose of Data Warehousing") are never list answers. */
const CAPTION_OR_TOC_RE = /^(?:(?:[Ff]igure|FIGURE|Fig\.|[Tt]able|TABLE)\s+\d+|\d+\s+[A-Z])/;
/** Stems ending in a dangling auxiliary/copula are truncated ("He took an ___ exam and was!"). */
const DANGLING_AUX_END_RE = /\b(?:was|were|is|are|be|been|has|have|had|can|could|will|would|shall|should|may|might)\s*[.!?]?$/i;
/** Single-letter OCR subjects ("L was born in ___, Laguna."); A/I are real words. */
const SINGLE_LETTER_SUBJ_RE = /^([A-HJ-Z])\s+(?:was|is|were|are|had|has)\b/;
/** Textbook cross-references ("see Chapter 5", "Section 3.2") are not self-contained facts. */
export const CHAPTER_XREF_RE = /\bChapter\s+\d+\b|\bSection\s+\d+(?:\.\d+)?\b/i;
const DUP_ADJACENT_WORD_RE = /\b(\w+)\s+\1\b/i;
/** Single-word parents allowed for "___ involves" only when they look technical (acronym, CamelCase, domain suffix). */
const TECH_SINGLE_TERM_RE = /^(?:[A-Z]{2,}s?|.*[a-z][A-Z].*|.*[-\d].*|.*(?:tion|sion|ment|ity|ism|ware|ance|ence|ure|ics|ology|graphy|ing|ency|ancy|ization|ship|base|key|wall))$/;
const STANDALONE_DATE_RE = /^(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}$/i;

// ── Active Topic & Person Retention ─────────────────────────────────────────────
const LEADING_PERSON_PRONOUN_RE = /^(He|She|His|Her)\s+/;
const FEMALE_ROLE_RE = /^(?:the\s+|a\s+)?(?:mother|wife|daughter|sister|grandmother|aunt|niece|queen|princess|widow|lady|heroine|actress)\b/i;
const MALE_ROLE_RE = /^(?:the\s+|a\s+)?(?:father|husband|son|brother|grandfather|uncle|nephew|king|prince|widower|hero|actor)\b/i;

/**
 * Person mentions in one text span via compromise #Person (needs a #FirstName, or the span-leading
 * subject position, so stray surnames like "Cruz" in "Santa Cruz" are ignored). Gender hint comes from
 * #FemaleName / #MaleName or an appositive kinship role ("Teodora, the mother of ..."). Subject first.
 */
export function extractPersonMentions(text) {
  const src = String(text || '').trim();
  if (!src) return [];
  const out = [];
  let people = [];
  try {
    people = nlp(src).people().json();
  } catch {
    return [];
  }
  for (const p of people) {
    const terms = p.terms || [];
    const name = terms.map((t) => t.text).join(' ').replace(/[,.;:!?'’]+$/g, '').replace(/[,.;:]/g, '').trim();
    if (!name || !/^[A-Z]/.test(name)) continue;
    const firstTags = new Set(terms[0]?.tags || []);
    const leading = src.startsWith(name);
    if (!firstTags.has('FirstName') && !leading) continue;
    let gender = firstTags.has('FemaleName') ? 'f' : firstTags.has('MaleName') ? 'm' : null;
    const after = src.slice(src.indexOf(name) + name.length).replace(/^,\s*/, '');
    if (FEMALE_ROLE_RE.test(after)) gender = 'f';
    else if (MALE_ROLE_RE.test(after)) gender = 'm';
    if (out.some((o) => o.name === name)) continue;
    out.push({ name, gender, leading });
  }
  return out.sort((a, b) => Number(b.leading) - Number(a.leading));
}

/**
 * Rewrites a leading He/She/His/Her to the unambiguous gender-matching active person.
 * Returns null when the sentence has no leading pronoun or no single matching person.
 */
export function resolveLeadingPronoun(sentence, persons = []) {
  const m = LEADING_PERSON_PRONOUN_RE.exec(String(sentence || ''));
  if (!m || !persons.length) return null;
  const pron = m[1];
  const gender = pron === 'He' || pron === 'His' ? 'm' : 'f';
  const matching = persons.filter((p) => p.gender === gender);
  let person = matching[0] || null;
  if (!person) {
    const unknown = persons.filter((p) => !p.gender);
    // Gender unknown: only resolve when exactly one person is in scope and none contradict
    if (unknown.length === 1 && persons.length === 1) person = unknown[0];
  }
  if (!person) return null;
  const rest = sentence.slice(m[0].length);
  const isPossessive = pron === 'His' || (pron === 'Her' && !/^(?:was|is|became|had|has)\b/i.test(rest));
  const lead = isPossessive ? `${person.name}'s` : person.name;
  return { text: `${lead} ${rest}`, person };
}

const V16_CONJ_DISCOURSE_START_RE = /^(?:But|If|When|Because|Although|Though|While|Since|Unless|Whereas|However|Therefore|Usually|Often|Sometimes|Always|Never|Each|Every|Some|Many|Most|All|Both|Any|The\s+term)\b/i;

function isBadSubjectTerm(term) {
  const t = String(term || '').trim();
  return BAD_SUBJECT_START_RE.test(t) || BAD_SUBJECT_END_RE.test(t) || V16_CONJ_DISCOURSE_START_RE.test(t);
}

/** Finite clause = copula/modal/auxiliary or a non-gerund, non-participle verb ("encrypted backups" stays a noun phrase). */
function hasFiniteClause(text) {
  const doc = nlp(String(text || ''));
  return doc.match('(#Copula|#Modal|#Auxiliary)').found || doc.verbs().not('(#Gerund|#Participle|#PastTense)').found;
}

/** Subjectless finite predicate: leads with a finite verb/copula/modal ("is used to ...", "can be executed ..."). */
function startsWithFiniteVerb(text) {
  const first = nlp(String(text || '')).terms().first();
  return first.has('(#Copula|#Modal|#Auxiliary)') || (first.has('#Verb') && !first.has('(#Gerund|#Participle|#PastTense|#Noun|#Adjective)'));
}

const TIER_C_VERBS_RE = /^([A-Z][A-Za-z0-9\s/-]{1,55}?)\s+(?:(?:can|may|must|will|should|could|would|might)\s+)?(?:is\s+used\s+to|are\s+used\s+to|used\s+to|classif(?:y|ies)|implements?|uses|creates|generates|extracts|prevents?|protects?|ensures?|allows?|requires?|contains?|validates?|controls|manages|enables?|produces?|stores|splits?|restricts?|enforces?|maintains?|supports?|grants?|improves?|reduces?)\s+([^.;]{4,120})/;

const TIER_D_STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'all', 'also', 'although', 'always', 'among',
  'another', 'any', 'around', 'because', 'been', 'before', 'being', 'below', 'between', 'both',
  'could', 'different', 'does', 'doing', 'during', 'each', 'either', 'enough', 'every', 'first',
  'following', 'found', 'from', 'further', 'general', 'given', 'great', 'having', 'hence', 'here',
  'however', 'important', 'including', 'into', 'itself', 'just', 'large', 'later', 'least', 'less',
  'like', 'likely', 'made', 'mainly', 'make', 'makes', 'many', 'more', 'most', 'much', 'must',
  'neither', 'never', 'next', 'none', 'nothing', 'often', 'only', 'other', 'others', 'otherwise',
  'over', 'part', 'particular', 'perhaps', 'possible', 'provide', 'provides', 'quite', 'rather',
  'really', 'same', 'second', 'several', 'should', 'since', 'small', 'some', 'something', 'sometimes',
  'still', 'such', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'thing',
  'things', 'this', 'those', 'though', 'three', 'through', 'thus', 'together', 'toward', 'towards',
  'under', 'until', 'upon', 'used', 'using', 'usually', 'various', 'very', 'well', 'were', 'what',
  'when', 'where', 'whether', 'which', 'while', 'with', 'within', 'without', 'would', 'years',
  'making', 'creating', 'questions', 'question', 'protection', 'process', 'method', 'system',
  'systems', 'example', 'examples', 'information', 'approach', 'feature', 'features', 'result',
  'results', 'concept', 'concepts',
]);

function stripInlineBoilerplate(text) {
  return String(text || '')
    .replace(/Copyright\s*(?:©|\(c\))[^\n]*/gi, '')
    .replace(/\bSlide\s+\d+(?:\s*[-–]\s*\d+)?\b/gi, '')
    .replace(/\bPage\s+\d+(?:\s+of\s+\d+)?\b/gi, '')
    .replace(/\bPresented\s+by:\s*[^\n]*/gi, '')
    .replace(/\bPrepared\s+by:\s*[^\n]*/gi, '')
    .replace(/\bDate:\s*[^\n]*/gi, '');
}

function isCodeOrFormulaLine(str) {
  const s = String(str || '').trim();
  if (!s) return false;
  if (/[{};]|=>|<\?php|\$\w+|@[a-z-]+\b|<\/?[a-z]+[\s>]/i.test(s)) return true;
  if (/\b(?:margin|padding|color|background|display|position|font-size|keyframes|animation|transform|transition|border|width|height)\s*:/i.test(s)) return true;
  if (/\b(?:function|const|let|var|return|echo|foreach|public\s+class|namespace|SELECT\s+.+\s+FROM)\b/i.test(s)) return true;
  if (/[σΠ⋈∪∩×÷±≤≥≠≈∑∏√]/.test(s)) return true;
  if (/\bInput\s+A\b.*\bInput\s+B\b/i.test(s) || /^[01\s]{6,}$/.test(s)) return true;
  return false;
}

function isOcrNoise(str) {
  const s = String(str || '').trim();
  if (!s) return true;
  if (/\b20XX\b/i.test(s) || /^\d+(?:st|nd|rd|th)(?:\s+Edition)?$/i.test(s)) return true;
  if (/[bcdfghjklmnpqrstvwxz]{6,}/i.test(s)) return true;
  const nonWs = s.replace(/\s+/g, '');
  if (nonWs.length >= 4) {
    const junkChars = (nonWs.match(/[^A-Za-z0-9.,:;!?'"()\-/<>%+]/g) || []).length;
    if (junkChars / nonWs.length > 0.22) return true;
  }
  const openP = (s.match(/\(/g) || []).length;
  const closeP = (s.match(/\)/g) || []).length;
  const openB = (s.match(/\[/g) || []).length;
  const closeB = (s.match(/\]/g) || []).length;
  if (Math.abs(openP - closeP) > 1 || Math.abs(openB - closeB) > 1) return true;
  const toks = s.split(/\s+/).filter(Boolean);
  if (toks.length >= 4) {
    const shortJunk = toks.filter((t) => t.length <= 2 && !/^(?:in|on|at|by|to|of|or|is|as|an|a|be|we|it|no|if|up)$/i.test(t)).length;
    if (shortJunk / toks.length > 0.45) return true;
    const isolatedLetters = toks.filter((t) => /^[B-HJ-Zb-hj-z]$/.test(t)).length;
    if (isolatedLetters >= 3) return true;
  }
  return false;
}

function stripBoilerplatePreserveIndent(rawText) {
  const fixed = fixExtractedText(rawText);
  const inlineFixed = stripInlineBoilerplate(fixed)
    .replace(/\s*[•●▪■◼◦◆►▸»\uf0a7\uf0b7\uf0d8\uf0fc]\s*/g, '\n- ')
    // Any remaining Private-Use-Area glyphs (Wingdings/Symbol icon fonts) are noise
    .replace(/[\uE000-\uF8FF]/g, '');

  const keptLines = [];
  for (const rawLine of inlineFixed.split('\n')) {
    const leading = rawLine.match(/^[ ]+/)?.[0] || '';
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (keptLines.length && keptLines[keptLines.length - 1] !== '') keptLines.push('');
      continue;
    }
    if (BOILERPLATE_LINE_RE.test(trimmed) || FIGURE_TABLE_RE.test(trimmed) || TEXTBOOK_FOOTER_RE.test(trimmed) || ACTIVITY_PROMPT_RE.test(trimmed) || isOcrNoise(trimmed) || isCodeOrFormulaLine(trimmed)) {
      if (keptLines.length && keptLines[keptLines.length - 1] !== '') keptLines.push('');
      continue;
    }
    keptLines.push(`${leading}${trimmed}`);
  }
  return keptLines.join('\n').trim();
}

function isGluedToken(str) {
  const words = String(str || '').split(/\s+/);
  return words.some((w) => /[a-z]{3,}[A-Z][a-z]{2,}/.test(w) || /^[a-z]{17,}$/.test(w));
}

function protectDots(text) {
  return String(text || '')
    .replace(/\b(e\.g|i\.e|etc|vs|Dr|Fig|No|Prof|Mr|Ms|Mrs|Fr|St|Sr|Jr|Sta|Sto|Gov|Gen|Hon|Rev|Del|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\./gi, '$1__DOT__')
    // Single-capital initials ("M.H. Del Pilar", "Jose P. Rizal")
    .replace(/\b([A-Z])\.(?=\s*[A-Z])/g, '$1__DOT__')
    .replace(/\.NET\b/g, '__DOT__NET')
    .replace(/\.(js|ts|py|cs)\b/gi, '__DOT__$1')
    .replace(/(\d)\.(\d)/g, '$1__DOT__$2');
}

function restoreDots(text) {
  return String(text || '').replace(/__DOT__/g, '.');
}

function splitSentences(text) {
  const rawLines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!rawLines.length) return [];

  // Preserve periodless line boundaries unless the previous line clearly soft-wraps
  const blocks = [];
  for (const line of rawLines) {
    const prev = blocks[blocks.length - 1];
    if (
      prev &&
      !/[.!?]$/.test(prev) &&
      (WRAP_CONTINUATION_TAIL_RE.test(prev) || /^[a-z]/.test(line))
    ) {
      blocks[blocks.length - 1] = `${prev} ${line}`.replace(/\s+/g, ' ').trim();
    } else {
      blocks.push(line);
    }
  }

  const out = [];
  for (const block of blocks) {
    const protectedBlock = protectDots(block);
    for (const part of protectedBlock.split(/(?<=[.!?])\s+/)) {
      const s = restoreDots(part).trim();
      if (s.length >= 18 && s.length <= 380) out.push(s);
    }
  }
  return out;
}

function normalizeTermKey(str) {
  return normalizeSpace(str)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelyHeading(line) {
  const t = String(line || '').trim();
  if (!t || BULLET_LINE_RE.test(t)) return false;
  if (t.length < 3 || t.length > 85 || /[.!?]$/.test(t)) return false;
  if (/^(?:However|Moreover|Furthermore|Therefore|Thus|For example)\b/i.test(t)) return false;
  return true;
}

function isPluralTerm(term) {
  const t = String(term || '').trim().toLowerCase();
  return /\b(mechanisms|controls|measures|threats|policies|systems|models|users|accounts|privileges|techniques|issues|challenges|factors|levels)\b$/.test(t) ||
    (/[a-z]{3,}s$/.test(t) && !/(?:ss|us|is|as)$/.test(t));
}

function lcFirst(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  if (/^[A-Z]{2,}/.test(s)) return s;
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function buildSubjectlessStem(targetTerm, childPredicate) {
  const pred = String(childPredicate || '').trim().replace(/[.]+$/, '');
  const plural = isPluralTerm(targetTerm);
  if (/^(?:Used|Designed|Intended|Required|Applied|Employed|Handled|Recorded|Created|Granted|Defined)\s+/i.test(pred)) {
    return `___ ${plural ? 'are' : 'is'} ${lcFirst(pred)}.`;
  }
  return `___ ${lcFirst(pred)}.`;
}

const ACRONYM_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'for', 'and', 'or', 'in', 'on', 'to', 'by', 'with']);

function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * >= 2 acronym letters must appear, in order, among the expansion's word initials
 * (plus inner capitals "HyperText" -> h,t and "database" -> d,b for DBMS/DDBMS/RDBMS).
 * Rejects "SELECT (retrieval or read)" and "DX (hash join)".
 */
function acronymAligns(acronym, expansion) {
  const initials = expansion
    .split(/[\s/-]+/)
    .filter(Boolean)
    .flatMap((w) => (/^database/i.test(w) ? ['d', 'b'] : [w[0], ...(w.slice(1).match(/[A-Z]/g) || [])]))
    .join('')
    .toLowerCase();
  let pos = 0;
  let hits = 0;
  for (const ch of acronym.toLowerCase()) {
    const at = initials.indexOf(ch, pos);
    if (at === -1) continue;
    hits += 1;
    pos = at + 1;
  }
  return hits >= 2;
}

/** Headings must be noun phrases: no finite verb/copula/modal, pure numbers, or trailing colon. */
function isBadHeading(text) {
  const t = String(text || '').trim();
  if (/:$/.test(t) || /^\d+$/.test(t)) return true;
  if (BOILERPLATE_LINE_RE.test(t) || CAPTION_OR_TOC_RE.test(t) || /^(?:Resources|References|Presentation)$/i.test(t)) return true;
  return nlp(t).match('(#Verb|#Copula|#Modal|#Auxiliary)').not('(#Infinitive|#Gerund)').found;
}

const CARD_DEF_VERB_RE = /^(?:Refers\s+to|Aimed\s+to|Rose\s+to|Is\s+a\b|Is\s+an\b|Are\s+|Start\s+from|Consists\s+of|Represents\s+|Provides\s+|Defines\s+)/i;

/** Complete definitional sentence: >= 5 words, balanced parens, no dangling connective/preposition tail. */
function isCompleteSentence(text) {
  const t = String(text || '').trim().replace(/[.!]+$/, '');
  if (t.split(/\s+/).filter(Boolean).length < 5) return false;
  if ((t.match(/\(/g) || []).length !== (t.match(/\)/g) || []).length) return false;
  return !/(?:[,;:(&/-]|\b(?:and|or|but|nor|of|to|in|for|the|a|an|with|by|from))$/i.test(t);
}

/** Strict 2b card title: 1-5 word clean noun phrase. */
export function isStrictCardTitle(term) {
  const t = String(term || '').trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  return (
    words >= 1 && words <= 5 &&
    t.length >= 3 && t.length <= 55 &&
    /^[A-Z]/.test(t) &&
    !/[.:,!?]$/.test(t) &&
    !BULLET_LINE_RE.test(t) &&
    !GENERIC_LABEL_RE.test(t) &&
    !STANDALONE_DATE_RE.test(t) &&
    !isBadHeading(t)
  );
}

/** Strict 2b card definition line: leads with a definitional/action verb and is a complete sentence. */
export function isStrictCardDefinition(def) {
  const d = String(def || '').trim();
  return CARD_DEF_VERB_RE.test(d) && !/\?$/.test(d) && isCompleteSentence(d);
}

/**
 * 4-Layer Stem Leak Guard (Zero AI):
 * 1. Word-boundary literal match (including 2-3 char terms)
 * 2. Acronym <-> Expansion initials check (e.g. "distributed database management system" <-> "ddbms")
 * 3. Root / singular-plural overlap (e.g. "encrypted" <-> "encryption")
 */
export function hasStemLeak(stem, answer, { indicator = '' } = {}) {
  const s = String(stem || '').replace(/___/g, ' ').replace(/\s+/g, ' ').trim();
  const a = String(answer || '').trim();
  if (!s || a.length < 2) return false;
  if (indicator === 'acronym' && /^What does .+ stand for\?/i.test(String(stem || ''))) return false;

  const sLower = s.toLowerCase();
  const aLower = a.toLowerCase();

  // Layer 1: Word-boundary literal match (even for 2-3 char acronyms like EIS, SQL)
  if (aLower.length >= 2) {
    const litRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(aLower)}(?:$|[^a-z0-9])`, 'i');
    if (litRe.test(sLower)) return true;
  }

  // Layer 2: Acronym <-> Expansion initials check
  const stemTokens = sLower.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
  const allInitials = stemTokens.map((w) => w[0]).join('');
  const contentInitials = stemTokens.filter((w) => !ACRONYM_STOPWORDS.has(w)).map((w) => w[0]).join('');
  const dbInitials = stemTokens.flatMap((w) => (w === 'database' ? ['d', 'b'] : [w[0]])).join('');

  if (/^[A-Za-z]{2,8}$/.test(a)) {
    const isAllCaps = a === a.toUpperCase() && /[A-Z]/.test(a);
    const vowelCount = (aLower.match(/[aeiouy]/g) || []).length;
    const looksLikeAcronym = isAllCaps || (aLower.length >= 3 && aLower.length <= 6 && vowelCount <= 2 && !/^(?:and|the|for|are|but|not|you|all|can|had|her|was|one|our|out|day|get|has|him|his|how|man|new|now|old|see|two|way|who|boy|did|its|let|put|say|she|too|use)$/i.test(aLower));
    if (looksLikeAcronym && aLower.length >= 3 && (allInitials.includes(aLower) || contentInitials.includes(aLower) || dbInitials.includes(aLower))) {
      return true;
    }
  } else {
    const ansTokens = aLower.replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
    if (ansTokens.length >= 2 && ansTokens.length <= 6) {
      const acrAll = ansTokens.map((w) => w[0]).join('');
      const acrContent = ansTokens.filter((w) => !ACRONYM_STOPWORDS.has(w)).map((w) => w[0]).join('');
      for (const acr of [acrAll, acrContent]) {
        if (acr.length >= 3 && new RegExp(`\\b${escapeRegExp(acr)}\\b`, 'i').test(sLower)) {
          return true;
        }
      }
    }
  }

  // Layer 3: Root / singular-plural overlap + multi-word content-token overlap
  if (!/\s/.test(aLower) && aLower.length >= 6) {
    const root = aLower.replace(/(?:ies|es|s|ed|ing|tion|sion|ion)$/i, '');
    if (root.length >= 5) {
      const rootRe = new RegExp(`\\b${escapeRegExp(root)}[a-z]{0,5}\\b`, 'i');
      if (rootRe.test(sLower)) return true;
    }
  } else {
    const ansContent = aLower
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/[\s-]+/)
      .filter((w) => w.length >= 4 && !ACRONYM_STOPWORDS.has(w));
    if (ansContent.length >= 2) {
      const allPresent = ansContent.every((w) => {
        const root = w.replace(/(?:ies|es|s)$/i, '');
        return new RegExp(`\\b${escapeRegExp(root)}[a-z]{0,4}\\b`, 'i').test(sLower);
      });
      if (allPresent) return true;
    }
  }

  return false;
}

/**
 * Pure-JS Deterministic MCQ Variation Generator (Zero AI).
 * Produces an inverted/flipped variation strictly checked by hasStemLeak().
 */
export function generateDeterministicVariation(cand) {
  if (!cand || !cand.correct_answer || !cand.question_snippet) return null;
  const ans = String(cand.correct_answer).trim();
  const term = String(cand.target_term || '').trim();
  const qSnip = String(cand.question_snippet || '').trim();
  let variation = null;

  if (cand.appositive_gloss) {
    variation = {
      variation_type: 'appositive_gloss',
      stem: `In this context, what does "${ans}" refer to?`,
      correct_answer: cand.appositive_gloss,
    };
  } else if ((cand.indicator === 'enumeration' || cand.indicator === 'heading_bullet') && Array.isArray(cand.peer_terms) && cand.peer_terms.length >= 2) {
    const sample = [ans, ...cand.peer_terms.slice(0, 2)].join(', ');
    variation = {
      variation_type: 'member_to_category',
      stem: `${sample} are examples associated with ___.`,
      correct_answer: term,
    };
  } else if (cand.indicator === 'definition' && ans.toLowerCase() === term.toLowerCase()) {
    // Inverted definition: Short Question ("What is/are <Term>?") -> Long Definition Answer
    let pred = '';
    const escapedTerm = escapeRegExp(term);
    const colonOrEq = new RegExp(`^${escapedTerm}(?:\\s*\\([^)]+\\))?\\s*(?::|=|—|–|\\s-\\s)\\s*(.+)$`, 'i').exec(qSnip);
    const copula = new RegExp(`^${escapedTerm}(?:\\s*\\([^)]+\\))?\\s+(?:is\\s+defined\\s+as|refers\\s+to|means|is|are|consists\\s+of|comprises)\\s+(.+)$`, 'i').exec(qSnip);
    if (copula) pred = copula[1];
    else if (colonOrEq) pred = colonOrEq[1];
    else if (qSnip.length >= 20 && !qSnip.toLowerCase().includes(term.toLowerCase())) pred = qSnip;
    pred = pred.trim().replace(/[.;]+$/, '');
    if (pred.length >= 8 && pred.toLowerCase() !== ans.toLowerCase()) {
      const cleanTermQ = term.replace(/^(?:A|An)\s+/i, '');
      const qVerb = isPluralTerm(cleanTermQ) ? 'are' : 'is';
      variation = {
        variation_type: 'inverted_definition',
        stem: `What ${qVerb} ${cleanTermQ}?`,
        correct_answer: pred,
      };
    }
  } else if (cand.indicator === 'causal' && qSnip.toLowerCase().startsWith(ans.toLowerCase())) {
    const tail = qSnip.slice(ans.length).trim().replace(/[.]+$/, '');
    if (tail.length >= 10) {
      variation = {
        variation_type: 'subject_to_predicate',
        stem: `What does ${ans} do?`,
        correct_answer: tail,
      };
    }
  } else if (cand.indicator === 'passive') {
    const pm = /^([A-Z][A-Za-z0-9\s()-]{2,45}?)\s+(is|are|was|were)\s+([a-z]+(?:\s+[a-z]+){0,2})\s+(?:by|to)\s+/i.exec(qSnip);
    if (pm) {
      const subj = pm[1].trim();
      const aux = pm[2].toLowerCase();
      const verb = pm[3].toLowerCase();
      variation = {
        variation_type: 'passive_flip',
        stem: `What ${aux} ${verb} ${ans}?`,
        correct_answer: subj,
      };
    }
  }

  if (!variation || !variation.stem || !variation.correct_answer) return null;
  if (hasStemLeak(variation.stem, variation.correct_answer)) return null;
  return variation;
}

const ROADMAP_OR_LOGISTICS_RE =
  /\bSections?\s+\d+(?:\.\d+)?\b|\b(?:in this chapter|this chapter (?:discusses|presents|covers|introduces|summarizes)|rest of the chapter|readers interested|will be presented|briefly discusses|gives an overview|provides a brief|all students must|each team must|no individual submission|late submission|course grading|submission guideline)\b/i;
const SECTION_ANSWER_RE = /^(?:Section|Chapter|Slide|Figure|Table|Unit|Module)\s+\d/i;
const SINGLE_BADGE_RE = /^(?:UNIQUE|REQUIRED|OPTIONAL|IMPORTANT|NOTE|EXAMPLE|TRUE|FALSE)$/;
const DOUBLE_PREP_RE = /\b(?:with|of|for|to|by|from|about)\s+(?:in|on|at|for|to|of)\b/i;
const GENERIC_CLOZE_FILLER_RE = /^(?:numerous \w+|many \w+|several \w+|various \w+|profound\b.*|less thoroughly|medieval cast|spanish|spanish impact|filipino|american)$/i;

export function toPredicateStem(sentence, term) {
  const s = String(sentence || '').trim();
  const t = String(term || '').trim();
  if (!s || !t) return '';
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^(?:the|an?)\\s+${esc}\\b\\s*|^${esc}\\b\\s*`, 'i').exec(s);
  if (!m) return '';
  return s.slice(m[0].length).trim();
}

function cleanDropCaps(text) {
  return String(text || '')
    .replace(/(^|\n)([B-HJ-Z])\s+([a-z]{2,})\b/g, '$1$2$3')
    .replace(/(^|\n)([AI])\s+(n)\b/g, '$1$2$3');
}

function isTocOrOutlinePage(text) {
  const s = String(text || '');
  if ((s.match(/\bSections?\s+\d+\.\d+\b/gi) || []).length >= 3) return true;
  if (
    /\b(?:chapter\s+outline|table\s+of\s+contents|learning\s+objectives|course\s+syllabus|grading\s+system|course\s+outline|submission\s+guideline)\b/i.test(
      s.slice(0, 350)
    ) &&
    s.length < 2800
  ) {
    return true;
  }
  if (/(?:^|\n)\s*References\s*(?:\n|$)/i.test(s.slice(0, 120))) return true;
  return false;
}

function evaluateCandidate(cand, docTopicSet) {
  const reject = (blockCode, blockReason, ruleScore = null, adaptiveProb = null) => ({
    score: -1,
    ruleScore,
    adaptiveProb,
    blockCode,
    blockReason,
  });
  if (!cand) return reject('null_cand', 'Null candidate');
  const ans = cand.correct_answer || '';
  const stem = cand.draft_stem || '';
  if (ans.length < 2 || stem.length < 10) return reject('too_short', 'Answer < 2 chars or stem < 10 chars');
  if (BOILERPLATE_LINE_RE.test(ans) || BOILERPLATE_LINE_RE.test(cand.target_term)) return reject('boilerplate_line', 'Matched syllabus/header/boilerplate regex');
  if (/^https?:\/\//i.test(ans)) return reject('url_answer', 'URL answer');
  if (/^(?:\d+(?:st|nd|rd|th)|First|Second|Third|Fourth|Fifth|Sixth|Seventh)$/i.test(ans)) return reject('ordinal_answer', 'Bare ordinal answer');
  if (/^\d+\.\d+\b/.test(ans) || /^\d+\.\d+\b/.test(cand.target_term)) return reject('section_number', 'Section number in answer/target');
  if (CONTD_SUFFIX_RE.test(ans) || CONTD_SUFFIX_RE.test(cand.target_term) || /cont['’]?d\.?/i.test(stem)) return reject('contd_marker', "Slide continuation marker (cont'd)");
  if (isGluedToken(ans) || isGluedToken(stem)) return reject('glued_token', 'Glued OCR/layout token');
  if (isOcrNoise(ans) || isOcrNoise(stem)) return reject('ocr_noise', 'OCR noise detected');
  if (isCodeOrFormulaLine(ans) || isCodeOrFormulaLine(stem)) return reject('code_or_formula', 'Code or formula line');
  // v15 hard gates: textbook roadmaps, course logistics, double negatives, acronym leaks, badges, grammar stubs
  if (ROADMAP_OR_LOGISTICS_RE.test(stem) || ROADMAP_OR_LOGISTICS_RE.test(ans) || SECTION_ANSWER_RE.test(ans)) return reject('roadmap_logistics', 'Textbook roadmap, logistics, or section reference');
  if (SINGLE_BADGE_RE.test(ans.trim())) return reject('trivial_badge', 'Trivial single-word badge answer');
  if (
    (/^(?:no|not|never|none|less|without)\b/i.test(ans.trim()) || /^non-/i.test(ans.trim())) &&
    /\b(?:no|not|never|cannot|can't|doesn't|don't|without)\b/i.test(stem)
  ) {
    return reject('double_negative', 'Double-negative stem + answer');
  }
  if (/\bnot as\s+___\s+as\b/i.test(stem) && /^(?:less|more)\b/i.test(ans.trim())) return reject('not_as_blank_as', 'Ambiguous "not as ___ as" comparison');
  const stemAcros = new Set(stem.match(/\b[A-Z]{2,6}\b/g) || []);
  if ((ans.match(/\b[A-Z]{2,6}\b/g) || []).some((a) => stemAcros.has(a))) return reject('acronym_in_stem', 'Acronym in answer also appears in stem');
  if (cand.indicator !== 'acronym' && DOUBLE_PREP_RE.test(stem)) return reject('double_prep', 'Double preposition grammar error in stem');
  if (/^___\s*[:–—-]\s*/.test(stem) && stem.replace(/^___\s*[:–—-]\s*/, '').split(/\s+/).filter(Boolean).length < 5) return reject('short_colon_stub', 'Blank-colon stub under 5 words');
  // Reject truncated stems ending in dangling prepositions/articles/conjunctions or trailing hyphen (exempt "stand for?" acronyms)
  if (
    cand.indicator !== 'acronym' &&
    (/-\s*[.?]?$/.test(stem) || /\b(?:and|or|of|to|in|on|for|by|with|from|the|a|an|its|their|include|includes)\s*[.?]?$/i.test(stem))
  ) {
    return reject('dangling_end', 'Stem ends with trailing hyphen, preposition, article, or conjunction');
  }
  // Reject stems truncated on a dangling auxiliary/copula ("... exam and was!")
  if (cand.indicator !== 'acronym' && DANGLING_AUX_END_RE.test(stem)) return reject('dangling_aux', 'Stem ends with dangling auxiliary/copula');
  // Reject single-letter OCR subjects ("L was born in ___, Laguna.")
  if (SINGLE_LETTER_SUBJ_RE.test(stem) || SINGLE_LETTER_SUBJ_RE.test(String(cand.question_snippet || ''))) return reject('single_letter_subj', 'Single-letter OCR subject artifact');
  // Reject textbook chapter/section cross-references
  if (CHAPTER_XREF_RE.test(stem) || CHAPTER_XREF_RE.test(ans) || /^Chapter$/i.test(ans)) return reject('chapter_xref', 'Textbook chapter/section cross-reference');
  // List answers must not be figure captions or numbered TOC entries
  if ((cand.indicator === 'heading_bullet' || cand.indicator === 'enumeration') && (CAPTION_OR_TOC_RE.test(ans) || hasStemLeak(cand.target_term, ans))) return reject('caption_or_toc', 'Figure caption, TOC entry, or target leak in list item');
  // Reject ALL-CAPS multi-word cover titles (e.g. "SYSTEM DEVELOPMENT" / "LIFECYCLE AND")
  const isAllCapsMulti = (s) => s.length >= 6 && s === s.toUpperCase() && /\s/.test(s) && /[A-Z]/.test(s);
  if (isAllCapsMulti(ans) || isAllCapsMulti(cand.target_term)) return reject('all_caps_title', 'ALL-CAPS multi-word cover title');
  // Reject clipped answers ending in a dangling article, conjunction, or preposition
  if (/\b(?:the|a|an|and|or|of|to|in|on|for|by|with|from|into)$/i.test(ans)) return reject('clipped_answer', 'Clipped answer ending in article/conjunction/preposition');
  // Reject unbalanced opening parenthesis in clipped answers
  if ((ans.match(/\(/g)?.length || 0) > (ans.match(/\)/g)?.length || 0)) return reject('unbalanced_paren', 'Unbalanced opening parenthesis in answer');
  // Reject stem leaks (literal word-boundary, acronym-expansion initials, and root overlap)
  if (hasStemLeak(stem, ans, { indicator: cand.indicator })) return reject('stem_leak', 'Answer or root leaks in stem');
  // v16: reject leading-delimiter stems & conjunction fragments ("- A utility...", ": the...", "or software...")
  if (!/^___\s*[:–—-]\s+/.test(stem) && (/^[:–—\-•▪●◦‣∙*]+\s*/.test(stem) || /^(?:or|and)\s+/i.test(stem))) {
    return reject('leading_delimiter', 'Stem begins with stray delimiter or conjunction');
  }
  // Dummy/anaphoric/prepositional/fragment subjects never make a valid definition/causal/passive target
  if ((cand.indicator === 'definition' || cand.indicator === 'causal' || cand.indicator === 'passive') && isBadSubjectTerm(cand.target_term)) return reject('bad_subject', 'Dummy, anaphoric, or fragment subject term');

  let score = 45;
  const prior = {
    acronym: 30,
    definition: 28,
    nested_parent_child: 28,
    nested_3level: 27,
    wh_facet: 26,
    enumeration: 24,
    heading_bullet: 14,
    role: 22,
    causal: 21,
    passive: 21,
    cloze: 10,
  }[cand.indicator] ?? 15;
  score += prior;

  if (docTopicSet.has(normalizeTermKey(cand.target_term))) score += 10;
  if (Array.isArray(cand.peer_terms) && cand.peer_terms.length >= 2) score += 8;
  if (cand.definition_type === 'new') score += 4;
  if (cand.answer_scope === 'outside') score -= 2; // slight preference for self-contained inside items on ties

  const ansWords = ans.split(/\s+/).filter(Boolean).length;
  if (cand.indicator !== 'acronym') {
    if (ansWords >= 1 && ansWords <= 4) score += 12;
    else if (ansWords <= 6) score += 4;
    else if (ansWords <= 12) score -= 14;
    else score -= 28;
  } else if (ansWords >= 1 && ansWords <= 6) {
    score += 10;
  }

  const stemWords = stem.split(/\s+/).filter(Boolean).length;
  if (cand.indicator !== 'acronym' && stemWords < 5) score -= 12;

  if (PRONOUN_SUBJ_RE.test(cand.target_term)) score -= 35;
  if (cand.indicator === 'cloze' && TIER_D_STOPWORDS.has(ans.toLowerCase())) score -= 40;
  if (cand.indicator === 'cloze' && GENERIC_CLOZE_FILLER_RE.test(ans.trim())) score -= 15;

  if (score < 45) return reject('low_rule_score', `Rule score ${score} < 45`, score, null); // rule-score gate preserved (blend would otherwise shift the cutoff)
  const adaptiveProb = scoreWithAdaptiveWeights(cand, docTopicSet);
  if (adaptiveProb < 22 && cand.indicator !== 'acronym' && cand.indicator !== 'wh_facet' && cand.indicator !== 'nested_3level' && cand.indicator !== 'nested_parent_child') return reject('low_adaptive_prob', `Adaptive prob ${adaptiveProb} < 22`, score, adaptiveProb);
  const blended = Math.round(score * 0.94 + adaptiveProb * 0.06);

  // Tier D cloze never outranks a structural candidate
  const finalScore = cand.indicator === 'cloze' ? Math.min(blended, 59) : blended;
  return { score: finalScore, ruleScore: score, adaptiveProb, blockCode: null, blockReason: null };
}

function scoreCandidate(cand, docTopicSet) {
  return evaluateCandidate(cand, docTopicSet).score;
}

function makeCandidate({
  indicator,
  pageNo,
  targetTerm,
  sourceSnippet,
  questionSnippet,
  answerSnippet,
  draftStem,
  tier = 2,
  peerTerms = [],
  answerScope = 'inside',
  answerPage = null,
  definitionType = 'new',
  sourcePageEnd = null,
  appositiveGloss = null,
}) {
  const stripUnbalancedParen = (s) =>
    (s.match(/\(/g)?.length || 0) > (s.match(/\)/g)?.length || 0)
      ? s.replace(/\s*\([^)]*$/, '').trim()
      : s;
  const cleanTarget = stripUnbalancedParen(deriveTargetTerm(targetTerm));
  const cleanAnswer = stripUnbalancedParen(deriveTargetTerm(answerSnippet));
  if (!cleanTarget || !cleanAnswer || cleanTarget.length < 2 || cleanAnswer.length < 2) return null;
  const rawStem = draftStem || deriveBlankStem(questionSnippet, cleanAnswer) || `What ${indicator === 'causal' ? 'does' : 'is'} ${cleanTarget}?`;
  const stem = /^___\s*[:–—-]\s+/.test(rawStem)
    ? rawStem
    : rawStem.replace(/^[:–—\-•▪●◦‣∙*]+\s+/, '').trim();
  const SUBJECT_FIRST_INDICATORS = new Set(['definition', 'causal', 'nested_parent_child', 'nested_3level', 'passive']);
  const FINITE_VERB_START_RE = /^(?:is|are|was|were|refers|means|aimed|aims|start|starts|rose|uses|use|allows|enforces|manages|provides|consists|comprises|involves|occurs|serves|acts|functions|has|have|had|can|may|will|must|should|stores|generates|prevents|maps|eliminates|represents|exposes|converts|defines|describes|connects|determines|produces|contains|controls|handles|supports|enables|creates|builds|maintains|processes|performs|operates|executes|protects|restricts|grants|tracks|monitors|records|organizes|collects|combines|separates|transforms|reduces|increases|shortens)\b/i;
  let predicateStem = null;
  if (SUBJECT_FIRST_INDICATORS.has(indicator)) {
    if (/^___\s*[:–—-]\s+/.test(stem)) {
      const body = stem.replace(/^___\s*[:–—-]+\s*/, '').trim();
      if (body.length >= 10) {
        predicateStem = FINITE_VERB_START_RE.test(body)
          ? body.replace(/^(?:Refers|Aimed|Rose|Start)\b/, (w) => w.toLowerCase())
          : `is ${/^(?:A|An|The)\s+/.test(body) ? body[0].toLowerCase() + body.slice(1) : body}`;
      }
    } else if (/^___\s+/.test(stem)) {
      predicateStem = stem.replace(/^___\s+/, '').replace(/^[:–—\-•▪●◦‣∙*]+\s+/, '').trim();
    } else if (cleanAnswer.toLowerCase() === cleanTarget.toLowerCase()) {
      const stripped = toPredicateStem(questionSnippet, cleanAnswer);
      if (stripped && stripped.length >= 10) {
        predicateStem = stripped.replace(/^[:–—\-•▪●◦‣∙*]+\s+/, '').trim();
      }
    }
  }
  const cand = {
    indicator,
    source_page: pageNo,
    source_page_end: sourcePageEnd,
    target_term: cleanTarget,
    source_snippet: sourceSnippet,
    question_snippet: questionSnippet,
    answer_snippet: cleanAnswer,
    correct_answer: cleanAnswer,
    draft_stem: stem,
    stem_style: 'blank',
    predicate_stem: predicateStem,
    tier,
    peer_terms: peerTerms,
    answer_scope: answerScope,
    answer_page: answerPage,
    definition_type: definitionType,
    appositive_gloss: appositiveGloss,
    variant_type: 'mcq',
    score: 0,
    variation: null,
  };
  cand.variation = generateDeterministicVariation(cand);
  return cand;
}

function weighAppositivePair(termA, termB, docFreqMap) {
  const scoreSide = (raw, isFirst) => {
    const t = String(raw || '').trim();
    if (!t) return -999;
    let s = isFirst ? 15 : 0;
    if (/^[A-Z][a-z]/.test(t)) s += 30;
    const words = t.split(/\s+/).filter(Boolean);
    if (words.length >= 1 && words.length <= 2) s += 15;
    else if (words.length >= 4) s -= 20;
    if (/^(?:the|a|an|meaning|or)\b/i.test(t)) s -= 30;
    if (COMMON_GLOSS_WORDS.has(t.toLowerCase())) s -= 25;
    if (/(?:os|ia|ienda|tion|osis|ism|ity|ware|sql)$/i.test(t) || /-/.test(t) || /[a-z][A-Z]/.test(t)) {
      s += 15;
    }
    if (docFreqMap && (docFreqMap.get(t.toLowerCase()) || 0) >= 2) s += 5;
    return s;
  };
  return scoreSide(termA, true) >= scoreSide(termB, false) ? termA.trim() : termB.trim();
}

const CLOZE_TRIVIAL_WORDS = new Set([
  'in', 'on', 'at', 'by', 'to', 'of', 'for', 'we', 'the', 'a', 'an', 'as', 'is', 'are', 'was', 'were',
  'century', 'period', 'spanish', 'philippines', 'philippine', 'mexico', 'asia', 'europe',
  'people', 'country', 'class', 'group', 'system', 'data', 'information', 'way', 'time', 'thing',
  'area', 'society', 'rizal', 'filipinos', 'motherland', 'computers',
  'computer', 'storage', 'device', 'devices', 'monitor', 'program', 'software', 'hardware',
  'user', 'users', 'file', 'files', 'second', 'child', 'example', 'process', 'method',
  'table', 'value', 'values', 'number', 'numbers', 'part', 'type', 'form', 'level', 'model',
  'case', 'order', 'point', 'set', 'list', 'memory', 'text', 'page', 'line', 'word', 'words',
  'item', 'items',
]);

const posKey = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Word-level POS sets from one compromise parse: noun heads vs. never-blank function/verb words. */
function clozePosSets(doc) {
  const toSet = (m) => new Set(m.terms().out('array').map(posKey).filter(Boolean));
  return {
    nouns: toSet(doc.match('(#Noun|#ProperNoun|#Acronym)').not('(#Pronoun|#Determiner|#Conjunction|#Preposition|#Adverb|#Verb)')),
    banned: toSet(doc.match('(#Pronoun|#Determiner|#Conjunction|#Preposition|#Adverb|#Verb)')),
  };
}

function pickKeyPhraseForCloze(sentence, docFreqMap, doc) {
  // Skip CLI/code connection strings in Tier D Cloze
  if (/(?:Server=|Trusted_Connection=|Microsoft\.Entity|\s-[A-Z][a-z]+)/.test(sentence)) return null;
  const words = sentence.replace(/[.!?]+$/, '').split(/\s+/).filter(Boolean);
  if (words.length < 4) return null;
  const predStart = Math.floor(words.length * 0.4);
  const isAllCapsSentence = sentence.length >= 20 && sentence === sentence.toUpperCase() && /[A-Z]/.test(sentence);
  const { nouns, banned } = clozePosSets(doc);
  // compromise splits hyphenated words, so check each hyphen part
  const parts = (w) => w.split('-').map(posKey).filter(Boolean);
  const isNounWord = (w) => parts(w).length > 0 && parts(w).every((p) => nouns.has(p));
  const isBannedWord = (w) => parts(w).some((p) => banned.has(p) && !nouns.has(p));
  const isNounPhrase = (text) => {
    const ws = text.split(' ');
    return isNounWord(ws[ws.length - 1]) && !ws.some(isBannedWord);
  };

  if (!isAllCapsSentence) {
    // Prefer multi-word or predicate-zone capitalized phrases (never index 0 unless multi-word, never leading prepositions/trivial demonyms)
    const capPhrases = [];
    let cur = [];
    let curStart = 0;
    for (let i = 0; i < words.length; i++) {
      const clean = words[i].replace(/^[^A-Za-z0-9-]+|[^A-Za-z0-9-]+$/g, '');
      const low = clean.toLowerCase();
      if (
        /^[A-Z][A-Za-z0-9-]{1,}$/.test(clean) &&
        !TIER_D_STOPWORDS.has(low) &&
        !PARTICIPLE_SKIP_WORDS.has(low) &&
        !CLOZE_TRIVIAL_WORDS.has(low)
      ) {
        if (!cur.length) curStart = i;
        cur.push(clean);
        // Break phrase on trailing comma so "Acapulco, Mexico" doesn't lose its comma in deriveBlankStem
        if (/,$/.test(words[i])) {
          if (curStart > 0 || cur.length >= 2) capPhrases.push({ text: cur.join(' '), idx: curStart });
          cur = [];
        }
        continue;
      }
      if (cur.length) {
        if (curStart > 0 || cur.length >= 2) capPhrases.push({ text: cur.join(' '), idx: curStart });
        cur = [];
      }
    }
    if (cur.length && (curStart > 0 || cur.length >= 2)) capPhrases.push({ text: cur.join(' '), idx: curStart });
    const nounCapPhrases = capPhrases.filter((p) => isNounPhrase(p.text));
    if (nounCapPhrases.length) {
      nounCapPhrases.sort((a, b) => {
        const aPred = a.idx >= predStart ? 1 : 0;
        const bPred = b.idx >= predStart ? 1 : 0;
        if (aPred !== bPred) return bPred - aPred;
        return b.text.split(' ').length - a.text.split(' ').length || b.text.length - a.text.length;
      });
      return nounCapPhrases[0].text;
    }
  }

  // Fallback: predicate-zone non-stopword, non-participle, non-trivial >= 5 chars
  const candidates = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i].replace(/^[^A-Za-z0-9-]+|[^A-Za-z0-9-]+$/g, '');
    const low = w.toLowerCase();
    if (
      w.length >= 5 &&
      !TIER_D_STOPWORDS.has(low) &&
      !PARTICIPLE_SKIP_WORDS.has(low) &&
      !CLOZE_TRIVIAL_WORDS.has(low) &&
      !/ing$/i.test(low) &&
      isNounWord(w)
    ) {
      candidates.push({ word: w, idx: i, freq: docFreqMap.get(low) || 0 });
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const aPred = a.idx >= predStart ? 1 : 0;
    const bPred = b.idx >= predStart ? 1 : 0;
    if (aPred !== bPred) return bPred - aPred;
    return b.freq - a.freq || b.word.length - a.word.length;
  });
  return candidates[0].word;
}

/**
 * Builds a compact ~150-250 token Document Topic Outline (slide/section headings)
 * so Stage-2 Qwen has full-document topic awareness inside 4K context.
 */
export function buildDocumentTopicOutline(pages = []) {
  const lines = [];
  const seen = new Set();
  for (const page of pages) {
    const pageNo = Number(page.page_no || page.pageNumber || 1);
    const cleaned = stripBoilerplatePreserveIndent(page.extracted_text || page.text || '');
    if (!cleaned) continue;
    const rawLines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
    const heading = rawLines.find((l) => isLikelyHeading(l) && !CONTD_SUFFIX_RE.test(l));
    if (!heading) continue;
    const norm = normalizeTermKey(heading);
    if (seen.has(norm)) continue;
    seen.add(norm);
    lines.push(`p.${pageNo}: ${heading}`);
    if (lines.length >= 25) break;
  }
  return lines.join('\n');
}

const WRAP_CONTINUATION_TAIL_RE = /(?:\b(?:and|or|of|to|in|on|for|by|with|from|the|a|an|be|are|is|into|that|which|certain|various|cannot|must|used|applied)|,)$/i;

function parseOutlineUnits(lines) {
  const nodes = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const leading = raw.match(/^[ ]+/)?.[0]?.length || 0;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const isBullet = BULLET_LINE_RE.test(trimmed);
    const cleanText = trimmed.replace(BULLET_LINE_RE, '').trim();
    const depth = Math.floor(leading / 2) + (isBullet && leading === 0 ? 1 : 0);

    const prev = nodes[nodes.length - 1];
    if (
      prev &&
      !isBullet &&
      depth === prev.depth &&
      (WRAP_CONTINUATION_TAIL_RE.test(prev.cleanText) || /^[a-z]/.test(cleanText))
    ) {
      prev.raw = `${prev.raw}\n${trimmed}`;
      prev.cleanText = `${prev.cleanText} ${cleanText}`.replace(/\s+/g, ' ').trim();
      continue;
    }

    nodes.push({ raw: trimmed, cleanText, isBullet, depth, lineIdx: i, children: [] });
  }
  return nodes;
}

function buildHierarchyTree(nodes) {
  const roots = [];
  const stack = [];
  for (const n of nodes) {
    while (stack.length && stack[stack.length - 1].depth >= n.depth) {
      stack.pop();
    }
    if (stack.length) {
      stack[stack.length - 1].children.push(n);
    } else {
      roots.push(n);
    }
    stack.push(n);
  }
  return roots;
}

/**
 * Extracts deterministic cross-page, nested subject-hierarchy MCQ candidates
 * using Overgenerate-and-Rank (no early exit during extraction).
 */
export function extractNlCandidates(pages = [], { maxCandidates = 20, stemStyle = 'blank', trace = null } = {}) {
  const rawPool = [];
  const docFreqMap = new Map();
  const docTopicSet = new Set();
  const knownTerms = new Map(); // normalized key -> { targetTerm, answerSnippet, pageNo }
  const collectTrace = Boolean(trace && typeof trace === 'object');

  // Pre-clean all pages while preserving indentation (with v15 drop-cap cleanup & TOC/Outline skip)
  const rawCleanedPages = pages.map((page) => {
    const pageNo = Number(page.page_no || page.pageNumber || 1);
    const cleaned = stripBoilerplatePreserveIndent(cleanDropCaps(page.extracted_text || page.text || ''));
    return { pageNo, cleaned, lines: cleaned ? cleaned.split('\n') : [] };
  });
  const nonTocPages = rawCleanedPages.filter((pg) => !isTocOrOutlinePage(pg.cleaned));
  const cleanedPages = nonTocPages.length > 0 ? nonTocPages : rawCleanedPages;
  const skippedPages = collectTrace && nonTocPages.length > 0
    ? rawCleanedPages
      .filter((pg) => isTocOrOutlinePage(pg.cleaned))
      .map((pg) => ({ page: pg.pageNo, reason: 'toc_or_outline_page' }))
    : [];

  // Dynamic digit-normalized repeated-footer/header stripping across >= 25% of pages (min 3 pages)
  if (cleanedPages.length >= 3) {
    const linePageCounts = new Map();
    const threshold = Math.min(3, Math.max(2, Math.ceil(cleanedPages.length * 0.25)));
    const normFooterKey = (s) => s.replace(/\d+/g, '#').trim();
    for (const pg of cleanedPages) {
      const seenOnPage = new Set();
      for (const l of pg.lines) {
        const t = l.trim();
        const fk = normFooterKey(t);
        if (t.length >= 6 && t.length <= 110 && !seenOnPage.has(fk)) {
          seenOnPage.add(fk);
          linePageCounts.set(fk, (linePageCounts.get(fk) || 0) + 1);
        }
      }
    }
    const repeatedKeys = new Set();
    for (const [fk, cnt] of linePageCounts.entries()) {
      if (cnt >= threshold) repeatedKeys.add(fk);
    }
    if (repeatedKeys.size > 0) {
      for (const pg of cleanedPages) {
        pg.lines = pg.lines.map((l) => (repeatedKeys.has(normFooterKey(l.trim())) ? '' : l));
        pg.cleaned = pg.lines.join('\n').trim();
      }
    }
  }

  for (const pg of cleanedPages) {
    for (const tok of pg.cleaned.toLowerCase().split(/\W+/)) {
      if (tok.length >= 4) docFreqMap.set(tok, (docFreqMap.get(tok) || 0) + 1);
    }
  }

  // Cross-page context state
  let activeSlideHeading = null;
  let activeSlideHeadingPage = 1;
  let blockMainSubject = null;
  let lastMentionedSubject = null;
  // Active person(s) in scope for the current slide/topic, most recent subject first
  let activePersons = [];

  for (let pIdx = 0; pIdx < cleanedPages.length; pIdx++) {
    const { pageNo, cleaned, lines } = cleanedPages[pIdx];
    if (!cleaned) continue;

    // Also check if the next page stitches this page's discontinued last line
    let nextPageBridgesLastLine = false;
    if (pIdx + 1 < cleanedPages.length && cleanedPages[pIdx + 1].lines.length) {
      const currNonEmpty = lines.filter((l) => l.trim());
      const nextNonEmpty = cleanedPages[pIdx + 1].lines.filter((l) => l.trim());
      const currLast = currNonEmpty[currNonEmpty.length - 1]?.trim() || '';
      const nextFirst = nextNonEmpty[0]?.trim() || '';
      if (currLast && nextFirst && !/[.!?:]$/.test(currLast) && !BULLET_LINE_RE.test(currLast) && /^[a-z]/.test(nextFirst)) {
        nextPageBridgesLastLine = true;
      }
    }

    // Cross-page discontinued sentence stitch (Rule A): if previous page ended mid-sentence
    // and this page starts lowercase, merge the bridge sentence onto this page's prose pool
    let crossPageBridge = null;
    if (pIdx > 0 && cleanedPages[pIdx - 1].lines.length) {
      const prevLines = cleanedPages[pIdx - 1].lines.filter((l) => l.trim());
      const currLines = lines.filter((l) => l.trim());
      const prevLast = prevLines[prevLines.length - 1]?.trim() || '';
      const currFirst = currLines[0]?.trim() || '';
      if (
        prevLast && currFirst &&
        !/[.!?:]$/.test(prevLast) &&
        !BULLET_LINE_RE.test(prevLast) &&
        /^[a-z]/.test(currFirst)
      ) {
        crossPageBridge = {
          text: `${prevLast.replace(/-$/, '')} ${currFirst}`.trim(),
          pageNo: cleanedPages[pIdx - 1].pageNo,
          pageEnd: pageNo,
        };
      }
    }

    // Detect slide/page heading and handle (cont'd.) continuity (Rule B)
    const nonEmptyLines = lines.filter((l) => l.trim());
    const firstTrimmed = nonEmptyLines[0]?.trim() || '';
    let contdCarry = false;
    if (firstTrimmed && isLikelyHeading(firstTrimmed)) {
      const baseTitle = firstTrimmed.replace(CONTD_SUFFIX_RE, '').trim();
      if (CONTD_SUFFIX_RE.test(firstTrimmed) && activeSlideHeading && normalizeTermKey(baseTitle) === normalizeTermKey(activeSlideHeading)) {
        // Carry activeSlideHeading & blockMainSubject straight across (cont'd.) break!
        contdCarry = true;
      } else if (!CONTD_SUFFIX_RE.test(firstTrimmed)) {
        activeSlideHeading = baseTitle;
        activeSlideHeadingPage = pageNo;
        docTopicSet.add(normalizeTermKey(baseTitle));
        blockMainSubject = { term: baseTitle, pageNo, isPlural: isPluralTerm(baseTitle) };
      }
    }
    // Person scope follows the slide: carried only across an explicit (cont'd.) break, re-seeded from a person heading
    if (!contdCarry) {
      activePersons = [];
      if (activeSlideHeading && activeSlideHeadingPage === pageNo) {
        const headingText = activeSlideHeading === activeSlideHeading.toUpperCase()
          ? activeSlideHeading.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
          : activeSlideHeading;
        activePersons = extractPersonMentions(headingText);
      }
    }

    // 1. Hierarchical Outline & Heading+Bullet Extraction
    const outlineNodes = parseOutlineUnits(lines);
    const treeRoots = buildHierarchyTree(outlineNodes);
    const outlineCoveredLines = new Set();

    const walkOutline = (node, parentNode) => {
      // Skip pure (cont'd.) header lines as questions
      const cleanNoContd = node.cleanText.replace(CONTD_SUFFIX_RE, '').trim();
      if (CONTD_SUFFIX_RE.test(node.cleanText) && node.children.length > 0) {
        for (const ch of node.children) walkOutline(ch, node);
        return;
      }

      // Case A: Node has >= 2 direct children (e.g., "Security Goals" -> [Confidentiality, Integrity, Availability]
      // or "Threats to databases" -> [Loss of integrity, Loss of availability, Loss of confidentiality])
      const V16_NOISE_OUTLINE_RE = /https?:\/\/|\.\.\.|(?:\b(?:Asynch|Timeline making|Excellent|Good|Fair|Passed|Failed)\b)/i;
      if (
        node.children.length >= 2 &&
        node.cleanText.length >= 3 &&
        node.cleanText.length <= 85 &&
        (!node.isBullet || ENUM_HEADING_RE.test(cleanNoContd)) &&
        !V16_NOISE_OUTLINE_RE.test(cleanNoContd) &&
        !/[.,!?]$/.test(node.cleanText) &&
        !/^(?:Resources|References|Presentation)$/i.test(cleanNoContd) &&
        !isBadHeading(cleanNoContd)
      ) {
        const childTexts = node.children.map((c) => c.cleanText).filter((t) => t.length >= 2 && t.length <= 120 && !V16_NOISE_OUTLINE_RE.test(t) && !VERB_ENDING_PARENT_RE.test(t) && !CAPTION_OR_TOC_RE.test(t) && !CHAPTER_XREF_RE.test(t) && !hasStemLeak(cleanNoContd, t));
        if (childTexts.length >= 2) {
          outlineCoveredLines.add(node.raw);
          const isEnumKeyword = ENUM_HEADING_RE.test(cleanNoContd);
          const snippet = [node.raw, ...node.children.map((c) => c.raw)].join('\n');
          const draftStem = isEnumKeyword
            ? `Which of the following is one of the ${cleanNoContd.replace(/^types of\s+/i, '').toLowerCase()}?`
            : `Which of the following is associated with ${cleanNoContd}?`;

          rawPool.push(makeCandidate({
            indicator: isEnumKeyword ? 'enumeration' : 'heading_bullet',
            pageNo,
            targetTerm: cleanNoContd,
            sourceSnippet: snippet,
            questionSnippet: node.raw,
            answerSnippet: childTexts[0],
            draftStem,
            tier: 1,
            peerTerms: childTexts.slice(1),
            definitionType: 'new',
          }));
        }
      }

      // Case B: Parent Term -> Child Definition / Subjectless Predicate
      if (parentNode && node.children.length === 0) {
        const parentTerm = parentNode.cleanText.replace(/:\s*$/, '').replace(CONTD_SUFFIX_RE, '').trim();
        const parentWordCount = parentTerm.split(/\s+/).filter(Boolean).length;
        // Clipped/OCR-garbled parents ("The design should harmonize dimensions acr", "External External") are never answers
        const garbledParent =
          parentWordCount > 5 ||
          DUP_ADJACENT_WORD_RE.test(parentTerm) ||
          isOcrGibberishLine(parentTerm) ||
          isOcrGibberishLine(node.cleanText);
        const isSubjectless = !garbledParent && SUBJECTLESS_VERB_RE.test(node.cleanText);
        const childWords = node.cleanText.split(/\s+/).filter(Boolean).length;
        // "___ involves <child>" needs a multi-word or technical single-word parent, and a single-word parent never
        // heads a coordinated list ("Nonce" -> "light and full nodes")
        const childIsList = /\b(?:and|or)\b|,/i.test(node.cleanText);
        const leafParentOk =
          parentWordCount >= 2 ||
          (TECH_SINGLE_TERM_RE.test(parentTerm) && !childIsList);
        const isLeafFragment =
          !garbledParent &&
          leafParentOk &&
          childWords >= 3 &&
          childWords <= 18 &&
          !/[.!?,\-:]$/.test(node.cleanText) &&
          !/^\d/.test(node.cleanText) &&
          !/[:=|]/.test(node.cleanText) &&
          !isCodeOrFormulaLine(node.cleanText) &&
          !isOcrNoise(node.cleanText) &&
          !LEAF_BAD_START_RE.test(node.cleanText) &&
          (node.cleanText.match(/,/g) || []).length < 2 &&
          (node.cleanText.match(/\(/g) || []).length === (node.cleanText.match(/\)/g) || []).length &&
          !/[=<>+*^%√∑±≤≥≠]/.test(node.cleanText) &&
          !GENERIC_PARENT_RE.test(parentTerm) &&
          // Noun/gerund phrases ("controlling access") or subject+clause; never subjectless finite predicates
          !startsWithFiniteVerb(node.cleanText) &&
          parentNode.depth >= 1;

        const badParent =
          /^\d+\.\d+\b/.test(parentTerm) ||
          /^(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh)\b/i.test(parentTerm) ||
          /^(?:That|Which|Who|When|Where|How|If|But|And|Or)\b/i.test(parentTerm) ||
          V16_NOISE_OUTLINE_RE.test(parentTerm) ||
          V16_NOISE_OUTLINE_RE.test(node.cleanText) ||
          /\b(?:use this link|click here|submit|watch the video)\b/i.test(node.cleanText) ||
          /(?:-|\b(?:and|or|of|to|in|for|the))$/i.test(parentTerm) ||
          VERB_ENDING_PARENT_RE.test(parentTerm);

        if (!badParent && parentTerm.length >= 3 && parentTerm.length <= 75 && (isSubjectless || isLeafFragment)) {
          for (const rl of node.raw.split('\n')) outlineCoveredLines.add(rl.trim());
          const siblingPeers = (parentNode.parentChildren || [])
            .map((s) => s.cleanText)
            .filter((t) => t !== parentTerm);
          const snippet = `${parentNode.raw}\n${node.raw}`;
          const stem = isSubjectless
            ? buildSubjectlessStem(parentTerm, node.cleanText)
            : hasFiniteClause(node.cleanText)
              ? `___ occurs when ${lcFirst(node.cleanText)}.`
              : `___ involves ${lcFirst(node.cleanText)}.`;

          const key = normalizeTermKey(parentTerm);
          const existing = knownTerms.get(key);
          const defType = existing ? 'extension' : 'new';
          if (!existing) knownTerms.set(key, { targetTerm: parentTerm, answerSnippet: parentTerm, pageNo });

          rawPool.push(makeCandidate({
            indicator: parentNode.depth >= 1 ? 'nested_3level' : 'nested_parent_child',
            pageNo,
            targetTerm: parentTerm,
            sourceSnippet: snippet,
            questionSnippet: node.raw,
            answerSnippet: parentTerm,
            draftStem: stem,
            tier: parentNode.depth >= 1 ? 2 : 1,
            peerTerms: siblingPeers,
            answerScope: 'inside',
            definitionType: defType,
          }));
        }
      }

      for (const ch of node.children) {
        ch.parentChildren = node.children;
        walkOutline(ch, node);
      }
    };

    for (const root of treeRoots) {
      root.parentChildren = treeRoots;
      walkOutline(root, null);
    }

    // Also run flat consecutive Heading + >=2 bullet blocks (for unindented "- " lists)
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i].trim();
      // Skip headings walkOutline already emitted (same heading-bullet pair)
      if (!rawLine || BULLET_LINE_RE.test(rawLine) || CONTD_SUFFIX_RE.test(rawLine) || outlineCoveredLines.has(rawLine)) continue;
      const heading = rawLine.replace(CONTD_SUFFIX_RE, '').trim();
      if (heading.length < 3 || heading.length > 80 || /[.,!?]$/.test(heading) || /^(?:Resources|References|Presentation)$/i.test(heading)) continue;

      const bullets = [];
      let j = i + 1;
      // Peers share one indent level; deeper sub-bullets are details, not siblings
      const peerIndent = j < lines.length ? (lines[j].match(/^[ ]*/)?.[0].length || 0) : 0;
      while (j < lines.length && BULLET_LINE_RE.test(lines[j].trim())) {
        const sameLevel = (lines[j].match(/^[ ]*/)?.[0].length || 0) === peerIndent;
        const b = lines[j].trim().replace(BULLET_LINE_RE, '').trim();
        if (sameLevel && b.length >= 2 && b.length <= 120 && !VERB_ENDING_PARENT_RE.test(b) && !CAPTION_OR_TOC_RE.test(b) && !CHAPTER_XREF_RE.test(b) && !hasStemLeak(heading, b)) bullets.push(b);
        j += 1;
      }
      const isEnumKeyword = ENUM_HEADING_RE.test(heading);
      const minBullets = isEnumKeyword ? 2 : 3;
      const isGenericHeading =
        /^(?:Overview|Summary|Introduction|Agenda|Example|Activity|Requirements|Deliverables|Submission|Grading|Schedule|Notes)$/i.test(heading) ||
        (!isEnumKeyword && heading.split(/\s+/).filter((w) => w.length >= 3).length < 2);
      if (bullets.length >= minBullets && !isBadHeading(heading) && !isGenericHeading) {
        const snippet = [rawLine, ...bullets.map((b) => `- ${b}`)].join('\n');
        const draftStem = isEnumKeyword
          ? `Which of the following is one of the ${heading.replace(/^types of\s+/i, '').toLowerCase()}?`
          : `Which of the following is associated with ${heading}?`;
        rawPool.push(makeCandidate({
          indicator: isEnumKeyword ? 'enumeration' : 'heading_bullet',
          pageNo,
          targetTerm: heading,
          sourceSnippet: snippet,
          questionSnippet: rawLine,
          answerSnippet: bullets[0],
          draftStem,
          tier: 1,
          peerTerms: bullets.slice(1),
        }));
      }
    }

    // 2. Line-level Definitions, Acronyms & Equals (merge soft-wrapped continuation lines first)
    const mergedTierALines = [];
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const isBullet = BULLET_LINE_RE.test(trimmed);
      const prev = mergedTierALines[mergedTierALines.length - 1];
      if (
        prev &&
        !isBullet &&
        !prev.endedWithPeriod &&
        (WRAP_CONTINUATION_TAIL_RE.test(prev.text) || /^[a-z]/.test(trimmed))
      ) {
        prev.text = `${prev.text} ${trimmed}`.replace(/\s+/g, ' ').trim();
        prev.parts.push(trimmed);
        prev.endedWithPeriod = /[.!?]$/.test(trimmed);
      } else {
        mergedTierALines.push({
          raw: rawLine,
          text: trimmed,
          parts: [trimmed],
          endedWithPeriod: /[.!?]$/.test(trimmed),
        });
      }
    }

    const tierACoveredLines = new Set();
    for (const entry of mergedTierALines) {
      const line = entry.text.replace(BULLET_LINE_RE, '').trim();
      if (line.length < 6 || line.length > 280) continue;
      const isSingleSentenceLine = !/[.!?]\s+[A-Z]/.test(line);
      const markCovered = () => {
        for (const p of entry.parts) tierACoveredLines.add(p);
      };

      // Acronym expansion: "RBAC (Role-Based Access Control)"
      const acronymMatch = /\b([A-Z]{2,10})\s*\(\s*([A-Za-z][A-Za-z0-9\s/-]{3,80})\s*\)/.exec(line);
      if (acronymMatch) {
        const [, acronym, expansion] = acronymMatch;
        if (/\s/.test(expansion.trim()) && acronymAligns(acronym, expansion)) {
          if (isSingleSentenceLine && !/\s+(?:is|are|refers|means|assigns|restricts|stores|allows|prevents)\s+/i.test(line)) {
            markCovered();
          }
          knownTerms.set(normalizeTermKey(acronym), { targetTerm: acronym, answerSnippet: expansion.trim(), pageNo });
          knownTerms.set(normalizeTermKey(expansion.trim()), { targetTerm: expansion.trim(), answerSnippet: expansion.trim(), pageNo });
          rawPool.push(makeCandidate({
            indicator: 'acronym',
            pageNo,
            targetTerm: acronym,
            sourceSnippet: line,
            questionSnippet: line,
            answerSnippet: expansion.trim(),
            draftStem: `What does ${acronym} stand for?`,
            tier: 1,
          }));
          for (const wc of extractWhFacetCandidates(line, { pageNo, sourceSnippet: line, primarySubject: acronym, makeCandidate })) {
            if (wc) rawPool.push(wc);
          }
        }
      }

      // Equals definition: "Term = Definition"
      const protectedLine = protectDots(line);
      const equalsMatch = /^([A-Z][A-Za-z0-9_\s/()&-]{1,55}?)\s*=\s*([^.\n]{3,160})/.exec(protectedLine);
      if (equalsMatch) {
        const [, rawTerm, rawDef] = equalsMatch;
        const cleanTerm = restoreDots(rawTerm).trim();
        const cleanDef = restoreDots(rawDef).trim().replace(/[.;]+$/, '');
        if (!SKIP_COLON_PREFIX_RE.test(cleanTerm) && !/^\d+$/.test(cleanTerm) && cleanDef.length >= 3 && !isGluedToken(cleanDef)) {
          if (isSingleSentenceLine) markCovered();
          knownTerms.set(normalizeTermKey(cleanTerm), { targetTerm: cleanTerm, answerSnippet: cleanTerm, pageNo });
          lastMentionedSubject = { term: cleanTerm, pageNo, isPlural: isPluralTerm(cleanTerm) };
          const termWords = cleanTerm.split(/\s+/).filter(Boolean).length;
          const defWords = cleanDef.split(/\s+/).filter(Boolean).length;
          const preferShortTerm = termWords <= 5 && defWords >= 4 && cleanDef.length > cleanTerm.length;
          const chosenAns = preferShortTerm ? cleanTerm : cleanDef;
          const stem = preferShortTerm
            ? (line.includes(cleanTerm) ? line.replace(cleanTerm, '___') : `___ = ${cleanDef}.`)
            : (deriveBlankStem(line, cleanDef) || `What is ${cleanTerm}?`);
          rawPool.push(makeCandidate({
            indicator: 'definition',
            pageNo,
            targetTerm: cleanTerm,
            sourceSnippet: line,
            questionSnippet: line,
            answerSnippet: chosenAns,
            draftStem: stem,
            tier: 1,
          }));
          for (const wc of extractWhFacetCandidates(line, { pageNo, sourceSnippet: line, primarySubject: cleanTerm, makeCandidate })) {
            if (wc) rawPool.push(wc);
          }
        }
      }

      // Colon/dash definition: "Term: definition" | "Term — definition" | "Term - definition" (allow commas in dates like "November 17, 1869")
      const colonDashMatch = /^([A-Z][A-Za-z0-9_,\s/()&-]{1,55}?)\s*(?::|—|–|\s-\s)\s*([^.\n]{4,180})/.exec(protectedLine);
      if (colonDashMatch) {
        const [, rawTerm, rawDef] = colonDashMatch;
        let cleanTerm = restoreDots(rawTerm).trim();
        const cleanDef = restoreDots(rawDef).trim().replace(/[.;]+$/, '');
        // Title-case ALL-CAPS person/term names (like "FERDINAND MAGELLAN") when followed by a mixed-case definition
        const termIsAllCaps = cleanTerm.length >= 6 && cleanTerm === cleanTerm.toUpperCase() && /\s/.test(cleanTerm) && /[A-Z]/.test(cleanTerm);
        const defIsMixedCase = cleanDef !== cleanDef.toUpperCase();
        if (termIsAllCaps && defIsMixedCase) {
          cleanTerm = cleanTerm.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
        }
        const termWords = cleanTerm.split(/\s+/).filter(Boolean).length;
        const defWords = cleanDef.split(/\s+/).filter(Boolean).length;
        const preferShortTerm = termWords <= 5 && defWords >= 4 && cleanDef.length > cleanTerm.length;
        const isCleanColonDef =
          cleanTerm.length >= 3 &&
          !STANDALONE_DATE_RE.test(cleanTerm) && // dates belong to wh_facet
          !/\d{1,2}:\d{2}/.test(line) && // clock times
          !/https?:|www\./i.test(line) &&
          !/\|/.test(line) && // table rows
          !cleanDef.includes(':') && // merged multi-colon lists
          !/^(?:[,;:)&/-]|(?:and|or|but|nor)\b)/i.test(cleanDef) &&
          !/(?:[,;:(&/-]|\b(?:and|or|but|nor))$/i.test(cleanDef) &&
          !(preferShortTerm && GENERIC_LABEL_RE.test(cleanTerm));
        if (isCleanColonDef && !SKIP_COLON_PREFIX_RE.test(cleanTerm) && !/^\d+$/.test(cleanTerm) && cleanDef.length >= 4 && !isGluedToken(cleanDef)) {
          if (isSingleSentenceLine) markCovered();
          knownTerms.set(normalizeTermKey(cleanTerm), { targetTerm: cleanTerm, answerSnippet: cleanTerm, pageNo });
          lastMentionedSubject = { term: cleanTerm, pageNo, isPlural: isPluralTerm(cleanTerm) };
          const chosenAns = preferShortTerm ? cleanTerm : cleanDef;
          const stem = preferShortTerm
            ? (line.toLowerCase().includes(cleanTerm.toLowerCase()) ? line.replace(new RegExp(escapeRegExp(cleanTerm), 'i'), '___') : `___: ${cleanDef}.`)
            : (deriveBlankStem(line, cleanDef) || `What is ${cleanTerm}?`);
          rawPool.push(makeCandidate({
            indicator: 'definition',
            pageNo,
            targetTerm: cleanTerm,
            sourceSnippet: line,
            questionSnippet: line,
            answerSnippet: chosenAns,
            draftStem: stem,
            tier: 1,
          }));
          for (const wc of extractWhFacetCandidates(line, { pageNo, sourceSnippet: line, primarySubject: cleanTerm, makeCandidate })) {
            if (wc) rawPool.push(wc);
          }
        }
      }
    }

    // 2b. Strict 2-line card: clean noun-phrase title line followed by a definitional/action-verb line
    //     ("Galleon Trade" / "Refers to the ..."). Narrow on purpose so "___: Title" noise stays out.
    for (let k = 0; k + 1 < mergedTierALines.length; k++) {
      const termEntry = mergedTierALines[k];
      const defEntry = mergedTierALines[k + 1];
      const term = termEntry.text.trim();
      const def = defEntry.text.replace(BULLET_LINE_RE, '').trim();
      if (termEntry.parts.length !== 1 || outlineCoveredLines.has(term) || tierACoveredLines.has(term)) continue;
      if (!isStrictCardTitle(term) || !isStrictCardDefinition(def)) continue;
      if (BULLET_LINE_RE.test(defEntry.text.trim())) continue;

      const cleanDef = def.replace(/[.;!]+$/, '').trim();
      tierACoveredLines.add(term);
      for (const p of defEntry.parts) tierACoveredLines.add(p);
      const key = normalizeTermKey(term);
      const defType = knownTerms.has(key) ? 'extension' : 'new';
      if (!knownTerms.has(key)) knownTerms.set(key, { targetTerm: term, answerSnippet: term, pageNo });
      lastMentionedSubject = { term, pageNo, isPlural: isPluralTerm(term) };
      rawPool.push(makeCandidate({
        indicator: 'definition',
        pageNo,
        targetTerm: term,
        sourceSnippet: `${term}\n${def}`,
        questionSnippet: def,
        answerSnippet: term,
        draftStem: `___: ${cleanDef}.`,
        tier: 1,
        definitionType: defType,
      }));
      // Rich card definitions still emit their own atomic WHEN/WHERE/biographical facets
      for (const wc of extractWhFacetCandidates(def, { pageNo, sourceSnippet: `${term}\n${def}`, primarySubject: term, makeCandidate })) {
        if (wc) rawPool.push(wc);
      }
      k += 1;
    }

    // 3. Prose Blocks (with Discourse Frame Peeling, Nested Subject Stack & Coreference)
    const trimmedNonEmpty = lines.map((l) => l.trim()).filter(Boolean);
    const PROSE_VERB_LINE_RE = /\b(?:is|are|was|were|maps|eliminates|generates|represents|exposes|stores|prevents|allows|identified|designed|useful\s+if|paved\s+the\s+way|aimed\s+to)\b/i;
    let proseLines = lines.filter((l) => {
      const t = l.trim();
      if (!t || tierACoveredLines.has(t) || outlineCoveredLines.has(t)) return false;
      if (CONTD_SUFFIX_RE.test(t) && t.length <= 90) return false;
      if (isLikelyHeading(t) && !/[.!?]$/.test(t) && t.split(/\s+/).length <= 8 && !PROSE_VERB_LINE_RE.test(t)) return false;
      return true;
    });
    if (nextPageBridgesLastLine && proseLines.length > 0) {
      proseLines = proseLines.slice(0, -1);
    }
    if (crossPageBridge && proseLines.length > 0) {
      proseLines = proseLines.slice(1);
    }
    const sentences = splitSentences(proseLines.join('\n'));
    if (crossPageBridge) {
      sentences.unshift(crossPageBridge.text);
    }

    // Active person retention: rewrite leading He/She/His/Her to the in-scope person before extraction.
    // question_snippet keeps the original verbatim sentence (restored after extraction for UI highlighting).
    const prosePoolStart = rawPool.length;
    const resolvedToOriginal = new Map();
    const extractSentences = sentences.map((s) => {
      const r = resolveLeadingPronoun(s, activePersons);
      const text = r ? r.text : s;
      if (r) resolvedToOriginal.set(text, s);
      const mentions = extractPersonMentions(text);
      if (mentions.length) {
        activePersons = [...mentions, ...activePersons.filter((p) => !mentions.some((mm) => mm.name === p.name))].slice(0, 6);
      }
      return text;
    });

    const buildProseSourceContext = (idx) => {
      if (sentences.length <= 1) return sentences[idx];
      const lo = Math.max(0, idx - 1);
      const hi = Math.min(sentences.length - 1, idx + 1);
      const windowStr = sentences.slice(lo, hi + 1).join(' ');
      if (windowStr.length <= 380) return windowStr;
      if (idx + 1 < sentences.length) {
        const fwd = `${sentences[idx]} ${sentences[idx + 1]}`;
        if (fwd.length <= 380) return fwd;
      }
      if (idx - 1 >= 0) {
        const bwd = `${sentences[idx - 1]} ${sentences[idx]}`;
        if (bwd.length <= 380) return bwd;
      }
      return sentences[idx];
    };

    const coveredSentences = new Set();
    for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
      const sent = extractSentences[sIdx];
      if (/\?$/.test(sent)) {
        coveredSentences.add(sent);
        continue;
      }
      const isBridge = crossPageBridge && sentences[sIdx] === crossPageBridge.text;
      const sentPage = isBridge ? crossPageBridge.pageNo : pageNo;
      const sentPageEnd = isBridge ? crossPageBridge.pageEnd : null;
      const blockSource = isBridge ? sent : buildProseSourceContext(sIdx);

      // Peel leading bullet marker & discourse frame ("- ", "However, ", "In modern systems, ") while keeping sent verbatim
      const coreSent = sent.replace(/^[-•▪●◦‣∙*]+\s+/, '').replace(DISCOURSE_FRAME_RE, '').trim();

      if (sent.length >= 45) {
        for (const wc of extractWhFacetCandidates(sent, {
          pageNo: sentPage,
          sourceSnippet: blockSource,
          primarySubject: activeSlideHeading || '',
          makeCandidate,
        })) {
          if (wc) rawPool.push(wc);
        }
      }

      // 3a. "X converts A into B"
      const convMatch = /^([A-Z][A-Za-z0-9\s()-]{2,55}?)\s+converts\s+(.{3,60}?)\s+into\s+([^.,;]{3,60})/i.exec(coreSent);
      if (convMatch) {
        const [, subj, , obj] = convMatch;
        const cleanSubj = subj.trim();
        coveredSentences.add(sent);
        lastMentionedSubject = { term: cleanSubj, pageNo: sentPage, isPlural: isPluralTerm(cleanSubj), sentIdx: sIdx };
        if (!blockMainSubject) blockMainSubject = lastMentionedSubject;
        rawPool.push(makeCandidate({
          indicator: 'definition',
          pageNo: sentPage,
          sourcePageEnd: sentPageEnd,
          targetTerm: cleanSubj,
          sourceSnippet: blockSource,
          questionSnippet: sent,
          answerSnippet: obj,
          draftStem: deriveBlankStem(sent, obj) || `What does ${cleanSubj} convert data into?`,
          tier: 1,
        }));
        continue;
      }

      // 3b. "X is defined as / refers to / means / is a/an/the / is often called Y" -> Primary Long-Stem -> Short-Term
      const defMatch = /^([A-Z][A-Za-z0-9\s()-]{2,55}?)\s+(?:is defined as|can be defined as|is often called|is known as|refers to|means|is an?|is the|are an?|are the|was an?|was the|were|consists of|comprises)\s+([^.;]{4,240})/i.exec(coreSent);
      if (defMatch) {
        const [, subj, pred] = defMatch;
        const cleanSubj = subj.trim();
        coveredSentences.add(sent);
        const key = normalizeTermKey(cleanSubj);
        const defType = knownTerms.has(key) ? 'extension' : 'new';
        if (!knownTerms.has(key)) knownTerms.set(key, { targetTerm: cleanSubj, answerSnippet: cleanSubj, pageNo: sentPage });
        lastMentionedSubject = { term: cleanSubj, pageNo: sentPage, isPlural: isPluralTerm(cleanSubj), sentIdx: sIdx };
        if (!blockMainSubject) blockMainSubject = lastMentionedSubject;
        const subjWords = cleanSubj.split(/\s+/).filter(Boolean).length;
        const predWords = pred.trim().split(/\s+/).filter(Boolean).length;
        const preferShortTerm = subjWords <= 5 && predWords >= 4 && pred.trim().length > cleanSubj.length;
        const chosenAns = preferShortTerm ? cleanSubj : pred;
        const stem = preferShortTerm
          ? (sent.includes(cleanSubj) ? sent.replace(cleanSubj, '___') : `___ ${coreSent.slice(cleanSubj.length).trim()}`)
          : (deriveBlankStem(sent, pred) || `What is ${cleanSubj}?`);
        rawPool.push(makeCandidate({
          indicator: 'definition',
          pageNo: sentPage,
          sourcePageEnd: sentPageEnd,
          targetTerm: cleanSubj,
          sourceSnippet: blockSource,
          questionSnippet: sent,
          answerSnippet: chosenAns,
          draftStem: stem,
          tier: 1,
          definitionType: defType,
        }));
        continue;
      }

      // 3b-2. Appositive / Translation Clauses ("known as (the) X", "A, or B", "A or the B")
      const knownAsMatch = /\bknown\s+as\s+(?:the\s+)?([A-Z][A-Za-z0-9-]{2,35}(?:\s+[A-Z][A-Za-z0-9-]{2,25})?)/.exec(coreSent);
      if (knownAsMatch) {
        const term = knownAsMatch[1].trim();
        const stem = deriveBlankStem(sent, term);
        if (stem && stem.includes('___')) {
          coveredSentences.add(sent);
          rawPool.push(makeCandidate({
            indicator: 'definition',
            pageNo: sentPage,
            sourcePageEnd: sentPageEnd,
            targetTerm: term,
            sourceSnippet: blockSource,
            questionSnippet: sent,
            answerSnippet: term,
            draftStem: stem,
            tier: 1,
          }));
          continue;
        }
      }

      const commaOrMatch = /\b([A-Za-z][A-Za-z-]{2,25}),\s+or\s+([A-Za-z][A-Za-z\s-]{2,35}?)(?:,|\.|;)/.exec(coreSent);
      if (commaOrMatch) {
        const winner = weighAppositivePair(commaOrMatch[1], commaOrMatch[2], docFreqMap);
        const gloss = winner === commaOrMatch[1].trim() ? commaOrMatch[2].trim() : commaOrMatch[1].trim();
        const stem = deriveBlankStem(sent, winner);
        if (stem && stem.includes('___')) {
          coveredSentences.add(sent);
          rawPool.push(makeCandidate({
            indicator: 'definition',
            pageNo: sentPage,
            sourcePageEnd: sentPageEnd,
            targetTerm: winner,
            sourceSnippet: blockSource,
            questionSnippet: sent,
            answerSnippet: winner,
            draftStem: stem,
            tier: 1,
            appositiveGloss: gloss,
          }));
          continue;
        }
      }

      const leadOrMatch = /^([A-Z][A-Za-z-]{2,30})\s+or\s+((?:the\s+)?[A-Za-z][A-Za-z\s-]{2,70}?)(?=\s+(?:is|are|was|were|played|became|had|have|has)\b|[.,;]|$)/.exec(coreSent);
      if (leadOrMatch) {
        const winner = weighAppositivePair(leadOrMatch[1], leadOrMatch[2], docFreqMap);
        const gloss = winner === leadOrMatch[1].trim() ? leadOrMatch[2].trim() : leadOrMatch[1].trim();
        const stem = deriveBlankStem(sent, winner);
        if (stem && stem.includes('___')) {
          coveredSentences.add(sent);
          rawPool.push(makeCandidate({
            indicator: 'definition',
            pageNo: sentPage,
            sourcePageEnd: sentPageEnd,
            targetTerm: winner,
            sourceSnippet: blockSource,
            questionSnippet: sent,
            answerSnippet: winner,
            draftStem: stem,
            tier: 1,
            appositiveGloss: gloss,
          }));
          continue;
        }
      }

      // 3c. Role: "X works as part of Y"
      const roleMatch = /^([A-Z][A-Za-z0-9\s-]{2,45}?)\s+works as part of\s+([^.;]{4,100})/i.exec(coreSent);
      if (roleMatch) {
        const [, subj, role] = roleMatch;
        coveredSentences.add(sent);
        lastMentionedSubject = { term: subj.trim(), pageNo: sentPage, isPlural: isPluralTerm(subj), sentIdx: sIdx };
        rawPool.push(makeCandidate({
          indicator: 'role',
          pageNo: sentPage,
          sourcePageEnd: sentPageEnd,
          targetTerm: subj,
          sourceSnippet: blockSource,
          questionSnippet: sent,
          answerSnippet: role,
          draftStem: deriveBlankStem(sent, role) || `What does ${subj.trim()} work as part of?`,
          tier: 2,
        }));
        continue;
      }

      // 3d. Passive voice (present + past narrative + compound clause split)
      const passiveMatch = /^([A-Z][A-Za-z0-9\s()-]{2,55}?)\s+(?:is|are)\s+(?:used\s+to|encrypted\s+by|protected\s+by|controlled\s+by|handled\s+by|enforced\s+by)\s+([^.;]{4,160})/i.exec(coreSent);
      if (passiveMatch) {
        const [, subj, obj] = passiveMatch;
        const cleanSubj = subj.trim();
        coveredSentences.add(sent);
        const subjWords = cleanSubj.split(/\s+/).filter(Boolean).length;
        const objWords = obj.trim().split(/\s+/).filter(Boolean).length;
        const preferSubj = subjWords <= 5 && !isBadSubjectTerm(cleanSubj) && objWords >= 5 && obj.trim().length > cleanSubj.length;
        rawPool.push(makeCandidate({
          indicator: 'passive',
          pageNo: sentPage,
          sourcePageEnd: sentPageEnd,
          targetTerm: cleanSubj,
          sourceSnippet: blockSource,
          questionSnippet: sent,
          answerSnippet: preferSubj ? cleanSubj : obj,
          draftStem: preferSubj
            ? (sent.includes(cleanSubj) ? sent.replace(cleanSubj, '___') : `___ ${coreSent.slice(cleanSubj.length).trim()}`)
            : (deriveBlankStem(sent, obj) || `How is ${cleanSubj} handled?`),
          tier: 2,
        }));
        continue;
      }

      const clauses = coreSent.length > 95 ? coreSent.split(/,\s+(?:and|but)\s+|;\s+/).map((c) => c.trim()).filter((c) => c.length >= 20) : [coreSent];
      let matchedPastClause = false;
      for (const clause of clauses) {
        const pastPassive = /(?:was|were|became)\s+(?:often\s+|also\s+)?(?:likened\s+to|dominated\s+by|governed\s+by|headed\s+by|ruled\s+by|replaced\s+by|controlled\s+by|exercised\s+through|subject\s+to)\s+([^.,;]{3,65})/i.exec(clause);
        if (pastPassive) {
          const targetObj = pastPassive[1].trim();
          const stem = deriveBlankStem(sent, targetObj);
          if (stem && stem.includes('___') && targetObj.split(/\s+/).length <= 6) {
            coveredSentences.add(sent);
            rawPool.push(makeCandidate({
              indicator: 'passive',
              pageNo: sentPage,
              sourcePageEnd: sentPageEnd,
              targetTerm: targetObj,
              sourceSnippet: blockSource,
              questionSnippet: sent,
              answerSnippet: targetObj,
              draftStem: stem,
              tier: 2,
            }));
            matchedPastClause = true;
            break;
          }
        }
      }
      if (matchedPastClause) continue;

      // 3e. Active action/mechanism verbs + Pronoun / Demonstrative NP Coreference (with Forward Command check)
      const actionMatch = TIER_C_VERBS_RE.exec(coreSent);
      if (actionMatch && !MODAL_WORD_RE.test(actionMatch[1])) {
        const [, subj] = actionMatch;
        const cleanSubj = subj.trim();
        coveredSentences.add(sent);

        if (PRONOUN_SUBJ_RE.test(cleanSubj) || DEMO_NP_RE.test(cleanSubj)) {
          let forwardCmd = null;
          if (/^this\s+(?:command|query|statement|tool)\b/i.test(cleanSubj)) {
            const sentIdxInLines = trimmedNonEmpty.findIndex((l) => l.includes(sent.slice(0, 24)));
            const nextLine = sentIdxInLines >= 0 ? trimmedNonEmpty[sentIdxInLines + 1] : '';
            const cmdMatch = /^([A-Za-z]+-[A-Za-z]+(?:\s+[A-Z][a-z]+)?|dotnet\s+\S+|npm\s+\S+|git\s+\S+|SELECT\b)/i.exec(nextLine || '');
            if (cmdMatch) {
              forwardCmd = { term: cmdMatch[1].trim(), pageNo: sentPage };
            }
          }
          // Coreference is strictly local: the antecedent must be on the same page AND in the immediately
          // preceding sentence. Never fall back to blockMainSubject / activeSlideHeading across unrelated
          // bullets or pages; the only carry-over is the first sentence of an explicit "(cont'd.)" slide.
          const localAnchor =
            lastMentionedSubject &&
            lastMentionedSubject.pageNo === sentPage &&
            Number.isInteger(lastMentionedSubject.sentIdx) &&
            sIdx - lastMentionedSubject.sentIdx >= 0 &&
            sIdx - lastMentionedSubject.sentIdx <= 1
              ? lastMentionedSubject
              : null;
          const contdAnchor = contdCarry && sIdx === 0 && !isBridge && activeSlideHeading
            ? { term: activeSlideHeading, pageNo: activeSlideHeadingPage }
            : null;
          const anchor = forwardCmd || localAnchor || contdAnchor;
          if (anchor) {
            const predicateTail = coreSent.slice(cleanSubj.length).trim().replace(/\.$/, '');
            rawPool.push(makeCandidate({
              indicator: 'causal',
              pageNo: sentPage,
              sourcePageEnd: sentPageEnd,
              targetTerm: anchor.term,
              sourceSnippet: blockSource,
              questionSnippet: sent,
              answerSnippet: anchor.term,
              draftStem: `Which ${forwardCmd ? 'command' : 'mechanism/concept'} ${predicateTail}?`,
              tier: 2,
              answerScope: forwardCmd ? 'inside' : 'outside',
              answerPage: anchor.pageNo,
              definitionType: 'extension',
            }));
            continue;
          }
        } else {
          const key = normalizeTermKey(cleanSubj);
          const defType = knownTerms.has(key) ? 'extension' : 'new';
          if (!knownTerms.has(key)) knownTerms.set(key, { targetTerm: cleanSubj, answerSnippet: cleanSubj, pageNo: sentPage });
          lastMentionedSubject = { term: cleanSubj, pageNo: sentPage, isPlural: isPluralTerm(cleanSubj), sentIdx: sIdx };
          if (!blockMainSubject) blockMainSubject = lastMentionedSubject;

          rawPool.push(makeCandidate({
            indicator: 'causal',
            pageNo: sentPage,
            sourcePageEnd: sentPageEnd,
            targetTerm: cleanSubj,
            sourceSnippet: blockSource,
            questionSnippet: sent,
            answerSnippet: cleanSubj,
            draftStem: deriveBlankStem(sent, cleanSubj) || `Which mechanism ${coreSent.slice(cleanSubj.length).trim().replace(/\.$/, '')}?`,
            tier: 2,
            definitionType: defType,
          }));
          continue;
        }
      }
    }

    // 4. Tier D: Salience Cloze (overgenerate, ranked below Tier A/B/C)
    for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
      const sent = extractSentences[sIdx];
      const cleanClozeSent = sent.replace(/^[-•▪●◦‣∙*]+\s+/, '').trim();
      // Cheap regex gates first; compromise parses only survivors, once per sentence
      if (coveredSentences.has(sent) || cleanClozeSent.length < 25 || !/[.!]$/.test(cleanClozeSent)) continue;
      if (cleanClozeSent.split(/\s+/).length < 8 || TIER_D_BAD_START_RE.test(cleanClozeSent) || isOcrNoise(cleanClozeSent) || isCodeOrFormulaLine(cleanClozeSent)) continue;
      // Unanchored 3rd-person pronoun openers ("He took an ___ exam ...") need a proper-noun anchor in the same sentence
      if (/^(?:He|She|They|We)\b/.test(cleanClozeSent) && !/\s[A-Z][a-z]{2,}/.test(cleanClozeSent.replace(/^\S+/, ''))) continue;
      const doc = nlp(cleanClozeSent);
      if (!doc.has('#Verb') || !doc.has('#Noun')) continue;
      const keyPhrase = pickKeyPhraseForCloze(cleanClozeSent, docFreqMap, doc);
      if (!keyPhrase || keyPhrase.length < 2) continue;
      // Skip subject-copula definitions where cloze picked an interior noun instead of the defined subject
      const copDef = /^([A-Z][A-Za-z0-9\s-]{2,45}?)\s+(?:is|are|was|were)\s+(?:a|an|the)\b/i.exec(cleanClozeSent);
      if (copDef && !copDef[1].toLowerCase().includes(keyPhrase.toLowerCase())) continue;
      const stem = deriveBlankStem(cleanClozeSent, keyPhrase);
      if (!stem || !stem.includes('___')) continue;
      rawPool.push(makeCandidate({
        indicator: 'cloze',
        pageNo,
        targetTerm: keyPhrase,
        sourceSnippet: buildProseSourceContext(sIdx),
        questionSnippet: sent,
        answerSnippet: keyPhrase,
        draftStem: stem,
        tier: 3,
      }));
    }

    // Restore verbatim question/source snippets on candidates built from pronoun-resolved sentences
    if (resolvedToOriginal.size) {
      for (let i = prosePoolStart; i < rawPool.length; i++) {
        const c = rawPool[i];
        if (!c) continue;
        const orig = resolvedToOriginal.get(c.question_snippet);
        if (orig === undefined) continue;
        c.question_snippet = orig;
        if (resolvedToOriginal.has(c.source_snippet)) c.source_snippet = orig;
        c.resolvedFromTopic = true;
      }
    }
  }

  // Stage 4: Score, Hard-Filter, Deduplicate, and Global Rank with Per-Page Diversity
  let scored = [];
  const seenKeys = new Set();
  const evalMap = collectTrace ? new Map() : null;
  const traceBlocked = [];
  const formatTraceItem = (cand, { bucket, rank = null, blockCode = null, blockReason = null, ev = null }) => {
    const usePredicate = stemStyle === 'predicate' && Boolean(cand.predicate_stem);
    return {
      page: cand.source_page,
      indicator: cand.indicator,
      stem_style: usePredicate ? 'predicate' : (cand.stem_style || 'blank'),
      draft_stem: usePredicate ? cand.predicate_stem : cand.draft_stem,
      correct_answer: cand.correct_answer,
      target_term: cand.target_term,
      source_snippet: String(cand.source_snippet || cand.question_snippet || '').slice(0, 320),
      score: cand.score ?? (ev && ev.score >= 0 ? ev.score : null),
      rule_score: ev?.ruleScore ?? null,
      adaptive_prob: ev?.adaptiveProb ?? null,
      bucket,
      block_code: blockCode,
      block_reason: blockReason,
      rank,
    };
  };

  for (const cand of rawPool) {
    if (!cand) continue;
    const ev = collectTrace ? evaluateCandidate(cand, docTopicSet) : null;
    const s = ev ? ev.score : scoreCandidate(cand, docTopicSet);
    if (s < 0) {
      if (collectTrace) {
        traceBlocked.push(formatTraceItem(cand, {
          bucket: 'blocked',
          blockCode: ev.blockCode,
          blockReason: ev.blockReason,
          ev,
        }));
      }
      continue; // hard/rule/adaptive gates applied inside scoreCandidate
    }
    const key = `${cand.source_page}:${cand.target_term.toLowerCase()}:${String(cand.question_snippet || '').slice(0, 30).toLowerCase()}:${String(cand.draft_stem || '').slice(0, 18).toLowerCase()}`;
    if (seenKeys.has(key)) {
      if (collectTrace) {
        traceBlocked.push(formatTraceItem(cand, {
          bucket: 'blocked',
          blockCode: 'dedup_seen_key',
          blockReason: 'Duplicate page + target + snippet/stem key',
          ev,
        }));
      }
      continue;
    }
    seenKeys.add(key);
    cand.score = s;
    if (collectTrace) evalMap.set(cand, ev);
    scored.push(cand);
  }
  // Tier D cloze only backfills thin sources; drop it once >= 5 structural candidates exist, or cap at 4
  const structCount = scored.filter((c) => c.indicator !== 'cloze').length;
  if (structCount >= 5) {
    if (collectTrace) {
      for (const c of scored) {
        if (c.indicator === 'cloze') {
          traceBlocked.push(formatTraceItem(c, {
            bucket: 'blocked',
            blockCode: 'cloze_pruned',
            blockReason: 'Tier-D cloze dropped (>= 5 structural candidates exist)',
            ev: evalMap.get(c),
          }));
        }
      }
    }
    scored = scored.filter((c) => c.indicator !== 'cloze');
  } else {
    let clozeKept = 0;
    const kept = [];
    for (const c of scored) {
      if (c.indicator !== 'cloze') {
        kept.push(c);
      } else if (clozeKept < 4) {
        clozeKept++;
        kept.push(c);
      } else if (collectTrace) {
        traceBlocked.push(formatTraceItem(c, {
          bucket: 'blocked',
          blockCode: 'cloze_pruned',
          blockReason: 'Tier-D cloze capped at 4 on thin source',
          ev: evalMap.get(c),
        }));
      }
    }
    scored = kept;
  }

  const applyStemStyle = (list) => {
    if (stemStyle === 'predicate') {
      for (const c of list) {
        if (c.predicate_stem) {
          c.draft_stem = c.predicate_stem;
          c.stem_style = 'predicate';
        }
      }
    }
    return list;
  };

  if (!Number.isFinite(maxCandidates)) {
    const ordered = scored.sort((a, b) => a.source_page - b.source_page || b.score - a.score);
    if (collectTrace) {
      const rankSorted = [...ordered].sort((a, b) => b.score - a.score || a.source_page - b.source_page);
      const rankByCand = new Map(rankSorted.map((c, idx) => [c, idx + 1]));
      const sentToAi = ordered.map((c) => formatTraceItem(c, { bucket: 'sent_to_ai', rank: rankByCand.get(c), ev: evalMap.get(c) }));
      trace.skippedPages = skippedPages;
      trace.sentToAi = sentToAi;
      trace.passedCapped = [];
      trace.blocked = traceBlocked;
      trace.counts = {
        rawTotal: sentToAi.length + traceBlocked.length,
        sentToAi: sentToAi.length,
        passedCapped: 0,
        blocked: traceBlocked.length,
        skippedPages: skippedPages.length,
      };
    }
    return applyStemStyle(ordered);
  }

  // Global rank DESC, then select top maxCandidates with per-page diversity cap (min 3/page in pass 1)
  scored.sort((a, b) => b.score - a.score || a.source_page - b.source_page);
  const picked = [];
  const pickedIds = new Set();
  const perPageCount = new Map();
  const perPageCap = Math.max(3, Math.ceil(maxCandidates / Math.max(1, cleanedPages.length)) + 1);

  for (const cand of scored) {
    if (picked.length >= maxCandidates) break;
    const cnt = perPageCount.get(cand.source_page) || 0;
    if (cnt >= perPageCap) continue;
    picked.push(cand);
    pickedIds.add(cand);
    perPageCount.set(cand.source_page, cnt + 1);
  }
  for (const cand of scored) {
    if (picked.length >= maxCandidates) break;
    if (!pickedIds.has(cand)) {
      picked.push(cand);
      pickedIds.add(cand);
    }
  }

  const orderedPicked = picked.sort((a, b) => a.source_page - b.source_page);
  if (collectTrace) {
    const rankByCand = new Map(scored.map((c, idx) => [c, idx + 1]));
    const sentToAi = orderedPicked.map((c) => formatTraceItem(c, {
      bucket: 'sent_to_ai',
      rank: rankByCand.get(c),
      ev: evalMap.get(c),
    }));
    const passedCapped = scored
      .filter((c) => !pickedIds.has(c))
      .map((c) => formatTraceItem(c, {
        bucket: 'passed_capped',
        rank: rankByCand.get(c),
        blockCode: 'capped_overflow',
        blockReason: `Passed AQG gates, cut by maxCandidates=${maxCandidates} cap`,
        ev: evalMap.get(c),
      }));
    trace.skippedPages = skippedPages;
    trace.sentToAi = sentToAi;
    trace.passedCapped = passedCapped;
    trace.blocked = traceBlocked;
    trace.counts = {
      rawTotal: sentToAi.length + passedCapped.length + traceBlocked.length,
      sentToAi: sentToAi.length,
      passedCapped: passedCapped.length,
      blocked: traceBlocked.length,
      skippedPages: skippedPages.length,
    };
  }

  // Return in chronological page order for clean quiz progression
  return applyStemStyle(orderedPicked);
}
