// Pure-JS Multi-Facet WH Question Generator (Zero AI).
// Inspired by Heilman & Smith (CMU Overgenerate-and-Rank):
// decomposes temporal/action clauses, resolves pronouns to the primary subject,
// lemmatizes past verbs to base form, and extracts WHO / WHEN / WHERE / HOW LONG facets.

import nlp from '../vendor/compromise.mjs';

// Anchored so "Marinduque" / "Mayon" are not mistaken for months
const MONTHS_RE = /^(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i;
const FULL_DATE_RE = /\b((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4})\b/i;
const PLACE_PREP_RE = /\b(?:on|in|at)\s+([A-Z][A-Za-z-]+(?:\s+[A-Z][A-Za-z-]+){0,3}(?:\s+(?:Island|City|Province|Bay|Sea|River|Strait|Canal|Peninsula|Palace|Church|University))?)\b/g;
const DURATION_RE = /\b(?:shortened|reduced|lasted|took)\s+(?:to\s+)?(\d+\s+(?:days?|weeks?|months?|years?|hours?|minutes?))\b/i;

export function toBaseVerb(pastVerb) {
  const v = String(pastVerb || '').trim().toLowerCase();
  if (!v) return '';
  // "they <verb>" forces a verb reading of an isolated word
  const base = nlp(`they ${v}`).verbs().toInfinitive().text().trim().toLowerCase();
  if (base && !/\s/.test(base)) return base;
  return v.replace(/ied$/, 'y').replace(/ed$/, '');
}

/** Finite verb present (gerunds/infinitives like "opening of ..." are fine as event nouns). */
function hasFiniteVerb(text) {
  return nlp(text).match('(#Verb|#Copula|#Modal|#Auxiliary)').not('(#Gerund|#Infinitive)').found;
}

/** First "<on|in|at> Place": PLACE_PREP_RE keeps multi-word local names (Homonhon Island); compromise #Place catches what it misses. */
function findPlace(text) {
  PLACE_PREP_RE.lastIndex = 0;
  let pm;
  while ((pm = PLACE_PREP_RE.exec(text)) !== null) {
    const place = pm[1].trim();
    if (!MONTHS_RE.test(place) && !nlp(place).has('#Date')) return { place, full: pm[0] };
  }
  const m = nlp(text).match('(on|in|at) #Place+').first();
  if (!m.found) return null;
  const full = m.text().replace(/[,.;:]+$/, '');
  return { place: full.replace(/^\S+\s+/, ''), full };
}

function cleanClauseTail(str) {
  let s = String(str || '').replace(/\s+/g, ' ').replace(/[,.;:]+$/, '').trim();
  while (/\s+(?:on|in|at|of|to|for|by|with|from|the|a|an|and|or)$/i.test(s)) {
    s = s.replace(/\s+(?:on|in|at|of|to|for|by|with|from|the|a|an|and|or)$/i, '').trim();
  }
  return s;
}

const CHAPTER_XREF_RE = /\bChapter\s+\d+\b|\bSection\s+\d+(?:\.\d+)?\b/i;
const SHORT_REAL_WORD_RE = /^(?:to|in|on|at|by|of|as|or|us|it|he|we|be|is|do|go|so|no|up|me|my|am|an|a|i)$/i;

/** Tail clipped mid-word ("... harmonize dimensions ac") ends in a 1-2 letter non-word. */
export function isTruncatedTail(str) {
  const m = /\b([a-z]{1,2})$/i.exec(String(str || '').trim());
  return Boolean(m) && !SHORT_REAL_WORD_RE.test(m[1]) && !/^[A-Z]{2}$/.test(m[1]);
}

/**
 * Extracts multiple WH-question facets (WHEN, WHERE, HOW LONG) from a single rich sentence.
 */
export function extractWhFacetCandidates(sentence, { pageNo, sourceSnippet, primarySubject = '', makeCandidate }) {
  const sent = String(sentence || '').trim();
  if (!sent || sent.length < 30 || /\?$/.test(sent) || typeof makeCandidate !== 'function') return [];
  const out = [];
  // Textbook cross-references ("as discussed in Chapter 5") never yield self-contained WHEN/WHERE facts
  const hasXref = CHAPTER_XREF_RE.test(sent);

  // 1. Decompose "when <he/she/they/Name> <pastVerb> <predicate>" action clauses
  const whenClause = hasXref ? null : /\bwhen\s+(he|she|they|[A-Z][A-Za-z-]+)\s+([a-z]+ed|made|led|began|built|wrote|came|went|took|became|fought|brought|sent)\s+([^.;]{8,140})/i.exec(sent);
  if (whenClause) {
    const [, rawSubj, pastVerb, rawTail] = whenClause;
    const isPronoun = /^(?:he|she|they)$/i.test(rawSubj);
    const subj = isPronoun && primarySubject ? primarySubject : (!isPronoun ? rawSubj : '');
    const baseVerb = toBaseVerb(pastVerb);

    if (subj && baseVerb) {
      // WHEN facet from action clause
      const dateM = FULL_DATE_RE.exec(rawTail);
      if (dateM) {
        const dateAns = dateM[1].trim();
        const tailNoDate = cleanClauseTail(rawTail.replace(new RegExp(`(?:\\b(?:on|in)\\s+)?${dateM[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), ''));
        if (tailNoDate.length >= 6 && !isTruncatedTail(tailNoDate)) {
          out.push(makeCandidate({
            indicator: 'wh_facet',
            pageNo,
            targetTerm: dateAns,
            sourceSnippet: sourceSnippet || sent,
            questionSnippet: sent,
            answerSnippet: dateAns,
            draftStem: `When did ${subj} ${baseVerb} ${tailNoDate}?`,
            tier: 1,
          }));
        }
      }

      // WHERE facet from action clause (regex prep-phrase first, compromise #Place fallback)
      const found = findPlace(rawTail);
      if (found) {
        const tailNoPlace = cleanClauseTail(rawTail.replace(found.full, ''));
        if (tailNoPlace.length >= 6 && !isTruncatedTail(tailNoPlace)) {
          out.push(makeCandidate({
            indicator: 'wh_facet',
            pageNo,
            targetTerm: found.place,
            sourceSnippet: sourceSnippet || sent,
            questionSnippet: sent,
            answerSnippet: found.place,
            draftStem: `Where did ${subj} ${baseVerb} ${tailNoPlace}?`,
            tier: 1,
          }));
        }
      }
    }
  }

  // 2. Standalone date-dash event ("November 17, 1869 – the opening of Suez Canal in Egypt") -> WHEN & WHERE
  const dateDash = hasXref ? null : /^((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4})\s*(?:–|—|-)\s*(?:the\s+)?([^.;]{8,140})/i.exec(sent);
  if (dateDash) {
    const [, dateAns, eventDesc] = dateDash;
    const shortEvent = cleanClauseTail(eventDesc.split(',')[0].trim());
    // "When was the <event>?" only reads well when <event> is a noun phrase, not a clause
    // Trailing relative clauses (\"the trade that had connected ...\") modify the head noun; check only the head NP
    const eventHead = shortEvent.replace(/\s+(?:that|which|who)\s+.+$/i, '').trim();
    const isEventNP = shortEvent.length >= 10 && eventHead.length >= 6 && !/[{}[\]|σΠ⋈]/.test(shortEvent) && !hasFiniteVerb(eventHead);
    if (isEventNP) {
      out.push(makeCandidate({
        indicator: 'wh_facet',
        pageNo,
        targetTerm: dateAns,
        sourceSnippet: sourceSnippet || sent,
        questionSnippet: sent,
        answerSnippet: dateAns,
        draftStem: `When was the ${shortEvent}?`,
        tier: 1,
      }));
    }
    const found = isEventNP ? findPlace(eventDesc) : null;
    if (found) {
      const { place } = found;
      const eventNoPlace = cleanClauseTail(shortEvent.replace(found.full, ''));
      if (eventNoPlace.length >= 8 && eventNoPlace !== shortEvent) {
        out.push(makeCandidate({
          indicator: 'wh_facet',
          pageNo,
          targetTerm: place,
          sourceSnippet: sourceSnippet || sent,
          questionSnippet: sent,
          answerSnippet: place,
          draftStem: `Where did the ${eventNoPlace} take place?`,
          tier: 2,
        }));
      }
    }
  }

  // 3. HOW LONG duration facet ("shortened to 30 days from more than two months")
  const durM = DURATION_RE.exec(sent);
  if (durM) {
    const durAns = durM[1].trim();
    const blanked = sent.replace(durAns, '___');
    if (blanked !== sent) {
      out.push(makeCandidate({
        indicator: 'wh_facet',
        pageNo,
        targetTerm: durAns,
        sourceSnippet: sourceSnippet || sent,
        questionSnippet: sent,
        answerSnippet: durAns,
        draftStem: blanked,
        tier: 1,
      }));
    }
  }

  // 4. Atomic biographical facets (appositive role, birth date, birth place) - each a separate atomic fact
  for (const c of extractBiographicalFacets(sent, { pageNo, sourceSnippet, primarySubject, makeCandidate })) {
    if (c) out.push(c);
  }

  return out;
}

const NON_NAME_LEAD_RE = /^(?:However|Moreover|Furthermore|Thus|Therefore|Also|Then|Today|Meanwhile|Finally|First|Second|Third|Later|Indeed|In|On|At|By|For|From|During|After|Before|The|A|An|This|That|These|Those|He|She|It|They|We|His|Her|Its|Their|Our|Some|Many|Most|Each|Every|When|While|Although|Because|If|As)$/;
const APPOSITIVE_ROLE_RE = /^([A-Z][A-Za-z-]+(?:\s+[A-Z][A-Za-z-]+){0,2}),\s+(the\s+|an?\s+)?([^,]{6,70}),\s+(was|is|were)\b/;
const LEAD_NAME_RE = /^([A-Z][a-z][A-Za-z-]*(?:\s+[A-Z][a-z][A-Za-z-]*){0,2})(?=,|\s+(?:was|is|were)\b)/;
const KINSHIP_ROLE_RE = /^(?:mother|father|son|daughter|brother|sister|wife|husband|parent|grand(?:mother|father|son|daughter)|uncle|aunt|cousin|nephew|niece)\s+of\b/i;
const BORN_DATE_RE = new RegExp(`\\bwas born\\b[^.;]*?\\bon\\s+${FULL_DATE_RE.source.replace(/^\\b/, '')}`, 'i');
const BORN_PLACE_RE = /\bwas born\s+in\s+([A-Z][A-Za-z\s-]{2,40}?)(?:,\s*([A-Z][A-Za-z\s-]{2,30}?))?(?=\s+on\b|[.;]|$)/;

function isNameLike(name) {
  const n = String(name || '').trim();
  if (!n || n.length < 3) return false;
  const first = n.split(/\s+/)[0];
  return !NON_NAME_LEAD_RE.test(first) && !MONTHS_RE.test(n);
}

/**
 * Atomic biographical facets from one rich sentence, e.g.
 * "Teodora, the mother of Jose Rizal, was ... born in Santa Cruz, Manila on November 14, 1827."
 *   -> "___ is the mother of Jose Rizal." / "Teodora was born on ___." / "Teodora was born in ___, Manila."
 */
export function extractBiographicalFacets(sentence, { pageNo, sourceSnippet, primarySubject = '', makeCandidate }) {
  const sent = String(sentence || '').trim();
  if (!sent || typeof makeCandidate !== 'function' || CHAPTER_XREF_RE.test(sent)) return [];
  const out = [];
  const push = (targetTerm, draftStem, tier = 1) => {
    out.push(makeCandidate({
      indicator: 'wh_facet',
      pageNo,
      targetTerm,
      sourceSnippet: sourceSnippet || sent,
      questionSnippet: sent,
      answerSnippet: targetTerm,
      draftStem,
      tier,
    }));
  };

  let name = '';
  const appo = APPOSITIVE_ROLE_RE.exec(sent);
  if (appo && isNameLike(appo[1])) {
    const [, appName, rawArticle = '', rawRole, verb] = appo;
    const role = rawRole.trim();
    // Role must be a noun phrase ("mother of Jose Rizal"), never a clause or a list fragment
    const roleOk = /^[a-z]/.test(role) && !/\b(?:and|or)$/i.test(role) && !hasFiniteVerb(role);
    if (roleOk) {
      name = appName.trim();
      const article = rawArticle.trim().toLowerCase() || 'the';
      const copula = verb === 'were' ? 'are' : (KINSHIP_ROLE_RE.test(role) ? 'is' : verb);
      push(name, `___ ${copula} ${article} ${role}.`);
    }
  }
  if (!name) {
    const lead = LEAD_NAME_RE.exec(sent);
    if (lead && isNameLike(lead[1])) name = lead[1].trim();
  }
  if (!name && primarySubject && /^(?:He|She)\s+was born\b/.test(sent) && nlp(primarySubject).has('#Person')) name = primarySubject;
  if (!name) return out;

  const bornDate = BORN_DATE_RE.exec(sent);
  if (bornDate) push(bornDate[1].trim(), `${name} was born on ___.`);

  const bornPlace = BORN_PLACE_RE.exec(sent);
  if (bornPlace) {
    const place = bornPlace[1].trim();
    const ctx = bornPlace[2] ? bornPlace[2].trim() : '';
    if (!MONTHS_RE.test(place) && (!ctx || !MONTHS_RE.test(ctx))) {
      push(place, `${name} was born in ___${ctx ? `, ${ctx}` : ''}.`);
    }
  }
  return out;
}
