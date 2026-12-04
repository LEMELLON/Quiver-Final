// Built-in Text Fixer & Coordinate-Based PDF Line Grouping for Quiver.
// Repairs spaced-out PDF glyph runs ("D a t a b a s e" -> "Database"), missing CamelCase/word
// boundaries ("servicesApplications" -> "services Applications"), and bullet formatting.
// Also reconstructs Tesseract OCR layout and drops OCR gibberish lines.

import nlp from './vendor/compromise.mjs';

// Membership only: compromise tags any unknown word as a Noun, so tagging cannot detect real words.
const LEXICON = nlp.model().one.lexicon;

const wordSet = (s) => new Set(s.split(' '));

const PROTECTED_TERMS = wordSet(
  'polyinstantiation ciphertext plaintext multilevel tablespace denormalization microservices stylesheet localhost autoincrement pseudocode middleware encomienda gobernadorcillo homonhon ilustrados principalia audiencia pueblos kabayanihan himpapawid sucesos filibusterismo katipunan malolos'
);
const FUNCTION_WORDS = wordSet('of in to the and for all into from with on at by as is or an');
const SHORT_WORDS = wordSet(
  'of in to an on at by as is or it be we os db if so do no up my he me us am go ai ip id ui ok vs'
);
const FOREIGN_SHORT_WORDS = wordSet('ng sa na ay si ni ka ko mo ba pa po de la el en un se lo su al es ya tu mi');
// Fallback so common lecture vocabulary does not depend on the lexicon's coverage.
const SUPPLEMENT_WORDS = wordSet(
  'objective database data security information system network access control server software hardware application user table query model process memory file value key record field schema transaction integrity availability confidentiality encryption authentication authorization copyright analytic analysis operating computer program design development management service relation relationship attribute entity index view role policy threat attack risk'
);
// Two-piece splits using these are usually one real word ("interprocess", "craftsmanship").
const AFFIXES = wordSet(
  'in on an un re de dis non pre sub mis out over under inter intra trans super multi micro macro semi anti auto counter cyber hyper photo tele meta para post fore self able ably ship ness less ment ward wards wise like hood some ful ling tion sion'
);

function isKnownWord(word) {
  const w = word.toLowerCase();
  const forms = [w];
  if (w.endsWith('s')) forms.push(w.slice(0, -1));
  if (w.endsWith('es')) forms.push(w.slice(0, -2));
  if (w.endsWith('ies')) forms.push(`${w.slice(0, -3)}y`);
  return forms.some(
    (f) =>
      f.length > 1 &&
      (PROTECTED_TERMS.has(f) || SUPPLEMENT_WORDS.has(f) || FUNCTION_WORDS.has(f) || Object.hasOwn(LEXICON, f))
  );
}

/** DP split of a glued lowercase token into known words; returns the token unchanged unless fully covered. */
const DERIVATIONAL_SUFFIX_RE =
  /(?:tion|sion|ment|ness|ity|ical|able|ible|ize|ise|ing|ed|ly|ous|ive|ary|ory|ist|ism|ship|hood|ance|ence|ant|ent|al|er|or|s)$/;

function splitGluedWord(tok) {
  if (tok.length > 80 || isKnownWord(tok)) return tok;
  // Valid derived words (implementation, generalization) are absent from the lemma-only lexicon;
  // only words that end in a glued function word may be split.
  if (tok.length >= 8 && DERIVATIONAL_SUFFIX_RE.test(tok) && !/(?:ofos|into|from|with|and|the|for|of|to|os)$/.test(tok)) {
    return tok;
  }
  const best = [{ cost: 0, parts: [] }];
  for (let end = 1; end <= tok.length; end++) {
    for (let start = 0; start < end; start++) {
      if (!best[start]) continue;
      const piece = tok.slice(start, end);
      let cost;
      if (piece.length === 1) {
        // "a" only when flanked by >=3-char segments; never "i"
        if (piece !== 'a' || end - start !== 1 || start < 3 || tok.length - end < 3) continue;
        cost = 11;
      } else if (FUNCTION_WORDS.has(piece)) cost = 8;
      else if (piece.length === 2) {
        if (!SHORT_WORDS.has(piece)) continue;
        cost = 11;
      } else if (isKnownWord(piece)) cost = piece.length === 3 ? 12 : 10;
      else continue;
      const total = best[start].cost + cost;
      if (!best[end] || total < best[end].cost) best[end] = { cost: total, parts: [...best[start].parts, piece] };
    }
  }
  const parts = best[tok.length]?.parts;
  if (!parts || parts.length < 2) return tok;
  // Two content words are usually a real compound ("smartphones"), so require a function word.
  if (parts.length === 2 && (!parts.some((p) => FUNCTION_WORDS.has(p)) || parts.some((p) => AFFIXES.has(p)))) {
    return tok;
  }
  return parts.join(' ');
}

/**
 * True only when a line has few real words AND an explicit OCR-garbage signal.
 * A low English hit rate alone never rejects (Tagalog, Spanish, names, acronym lists).
 */
const WEIRD_MIXED_CASE_RE = /[A-Z]{2,}[a-z]|[a-z][A-Z]{2,}|^[a-z]{1,2}[A-Z][a-z]/;
const KNOWN_MIXED_CASE_RE = /^(?:[A-Z]{2,6}s|SQLite|iOS|macOS|tvOS|watchOS|iPhone|iPad|eBay|OpenAPI|PostgreSQL|MySQL|NoSQL|GraphQL|FastAPI|WebAPI|PowerShell|GitHub|IaaS|PaaS|SaaS|DevOps|MongoDB|LaTeX|HTMLElement|IPv[46])$/;

export function isOcrGibberishLine(line) {
  const text = String(line || '').trim();
  if (!text) return false;
  const rawTokens = text.split(/[\s/]+/).map((t) => t.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ''));
  const weird = rawTokens.filter(
    (t) => WEIRD_MIXED_CASE_RE.test(t) && !KNOWN_MIXED_CASE_RE.test(t) && !PROTECTED_CAMEL_RE.test(t),
  ).length;
  const dictRate = () => {
    const ws = rawTokens.filter((t) => /^\p{L}+$/u.test(t) && !/^[A-Z]{2,6}s?$/.test(t));
    if (!ws.length) return 0;
    return ws.filter((t) => (t.length <= 2 ? SHORT_WORDS.has(t.toLowerCase()) : isKnownWord(t))).length / ws.length;
  };
  // Weird mixed-case OCR tokens ("SEr", "RFy", "ENGi") are an explicit garbage signal
  if (weird >= 2 || (weird >= 1 && dictRate() < 0.5)) return true;
  // Non-acronym ALL-CAPS gibberish ("CLNEPE") amid low-dictionary tokens
  if (
    rawTokens.some(
      (t) =>
        /^[A-Z]{5,7}$/.test(t) &&
        !ACRONYM_OR_KNOWN.test(t) &&
        (/[BCDFGHJKLMNPQRSTVWXZ]{3,}/.test(t) || !/[AEIOU]/.test(t)),
    ) &&
    dictRate() < 0.5
  ) {
    return true;
  }
  // Tagalog/Spanish markers and code-like lines are never filtered
  if (/(?<![A-Za-z])(?:ng|mga)(?![A-Za-z])|ñ|ción/i.test(text) || /[{};=]|\+\+|\(\)/.test(text)) return false;

  const tokens = text
    .split(/[\s\-/]+/)
    .map((t) => t.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, ''))
    .filter((t) => /^\p{L}+$/u.test(t));
  const isAcronym = (t) => /^[A-Z]{2,6}s?$/.test(t);
  const isWord = (t) =>
    isAcronym(t) ||
    /^[aAI]$/.test(t) ||
    (t.length <= 2
      ? SHORT_WORDS.has(t.toLowerCase()) || FOREIGN_SHORT_WORDS.has(t.toLowerCase())
      : isKnownWord(t));
  const unknown = tokens.filter((t) => !isWord(t));
  if (tokens.length && (tokens.length - unknown.length) / tokens.length >= 0.5) return false;

  // Uppercase single letters are exempt (relation schemas like "R(B, C, D)")
  const isolated = unknown.filter((t) => t.length <= 2 && t !== t.toUpperCase()).length;
  // Drop legitimate uses of the symbols (table separators, copyright notices) before counting
  const symbols = (
    text
      .replace(/ \| |\|\||copyright\s*©|©\s*\d{4}/gi, ' ')
      .match(/[|~©§®]/g) || []
  ).length;
  const caseFlip = unknown.some((t) => /^([A-Z])\1[a-z]{2,}$|^[A-Z]{2}[a-rt-y]$/.test(t));
  const consonants = unknown.some((t) => /[bcdfghjklmnpqrstvwxz]{5,}/i.test(t));

  return isolated >= 3 || symbols >= 2 || (symbols === 1 && isolated >= 1) || caseFlip || consonants;
}

const ACRONYM_OR_KNOWN = /^(SSL|TLS|SQL|HTTP|HTTPS|PDF|PPTX|DOCX|JSON|HTML|XML|API|URL|URI|RAG|LLM|GPU|CPU|RAM|ROM|MFA|CIA|MAC|DAC|RBAC|AES|RSA|SHA|MD5|DNS|TCP|UDP|IP|OS|DB|DBMS|AI|ML|NLP|QR|FSRS|AQG)$/;

const VALID_SINGLE_LETTER_WORDS = new Set(['a', 'A', 'I']);
const COMMON_TWO_LETTER_WORDS = new Set([
  'am', 'an', 'as', 'at', 'be', 'by', 'do', 'go', 'he', 'if', 'in', 'is',
  'it', 'me', 'my', 'no', 'of', 'on', 'or', 'so', 'to', 'up', 'us', 'we',
  'oh', 'ok',
]);
const COMMON_THREE_LETTER_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her',
  'was', 'one', 'our', 'out', 'day', 'get', 'has', 'him', 'his', 'how',
  'its', 'may', 'new', 'now', 'old', 'see', 'two', 'way', 'who', 'did',
  'let', 'put', 'say', 'she', 'too', 'use', 'via', 'per', 'had',
]);

function isCommonTwoLetterWord(tok) {
  if (tok.length !== 2) return false;
  if (tok === tok.toUpperCase() && tok !== 'OK') return false;
  return COMMON_TWO_LETTER_WORDS.has(tok.toLowerCase());
}

function isKerningRun(tokens) {
  if (tokens.length < 2) return false;
  const singleCount = tokens.filter((t) => t.length === 1).length;
  if (singleCount >= 3) return true;
  return tokens.some((t) => {
    if (t.length === 1) return !VALID_SINGLE_LETTER_WORDS.has(t);
    if (t.length === 2) return !isCommonTwoLetterWord(t);
    return true;
  });
}

/**
 * Collapses runs of 1-2 letter space-separated PDF kerning fragments
 * (e.g. "D a t a b a s e" -> "Database", "D i s c r e t i ona r y" -> "Discretionary",
 * "SS L" -> "SSL") while preserving normal 1-letter words ("a", "I").
 */
export function fixPdfKerningSpacing(text) {
  if (!text) return '';
  return String(text)
    .split('\n')
    .map((line) => {
      const parts = line.split(/( +)/);
      const out = [];
      let i = 0;
      while (i < parts.length) {
        const tok = parts[i];
        if (/^[A-Za-z]{1,2}$/.test(tok)) {
          const runTokens = [tok];
          let j = i + 1;
          while (j + 1 < parts.length && parts[j] === ' ' && /^[A-Za-z]{1,2}$/.test(parts[j + 1])) {
            runTokens.push(parts[j + 1]);
            j += 2;
          }
          if (isKerningRun(runTokens)) {
            out.push({ text: runTokens.join(''), collapsed: true });
            i = j;
            continue;
          }
        }
        out.push({ text: tok, collapsed: false });
        i += 1;
      }

      const merged = [];
      for (let k = 0; k < out.length; k++) {
        const cur = out[k];
        if (
          cur.collapsed &&
          k + 4 < out.length &&
          out[k + 1].text === ' ' &&
          /^[a-z]{2,3}$/.test(out[k + 2].text) &&
          !COMMON_THREE_LETTER_WORDS.has(out[k + 2].text) &&
          !COMMON_TWO_LETTER_WORDS.has(out[k + 2].text) &&
          out[k + 3].text === ' ' &&
          out[k + 4].collapsed
        ) {
          out[k + 4] = {
            text: cur.text + out[k + 2].text + out[k + 4].text,
            collapsed: true,
          };
          k += 3;
          continue;
        }
        merged.push(cur.text);
      }

      return merged.join('');
    })
    .join('\n');
}

const PROTECTED_CAMEL_RE = /^(?:DbContext|DbSet|JavaScript|TypeScript|OpenAPI|NuGet|SqlServer|EntityFramework|OutputDir|ChatGPT|PostgreSQL|MySQL|NoSQL|PowerShell|GitHub|GraphQL|FastAPI|WebAPI|Async|ToListAsync|Scaffold-DbContext|SchoolDB)$/i;

function splitJoinedBoundaries(text) {
  // Insert space at lowercase->Uppercase boundary ("RamezElmasri" -> "Ramez Elmasri", "systemsTypes" -> "systems Types")
  // while keeping known acronyms, PascalCase technical identifiers, and CLI/code tokens intact.
  let out = text.replace(/\b[A-Za-z0-9_.-]+(?:<[A-Za-z0-9_]+>)?\b/g, (tok) => {
    if (
      PROTECTED_CAMEL_RE.test(tok) ||
      /(?:DbContext|DbSet|JavaScript|TypeScript|OpenAPI|NuGet|SqlServer|EntityFramework|OutputDir|ChatGPT|Async|LaPadula)/i.test(tok) ||
      tok.includes('.') ||
      tok.includes('<') ||
      tok.startsWith('-')
    ) {
      return tok;
    }
    return tok.replace(/([a-z])([A-Z])/g, (m, a, b, offset, full) => {
      const around = full.slice(Math.max(0, offset - 3), offset + 5);
      if (ACRONYM_OR_KNOWN.test(around)) return m;
      return `${a} ${b}`;
    });
  });
  // Insert space after punctuation followed directly by a letter (except decimals/URLs)
  out = out.replace(/([,;:])([A-Za-z])/g, '$1 $2');
  // Split missing space before parenthetical glosses like "relation(table)" while preserving "class(S)"
  out = out.replace(/([a-z]{3,})\(([a-z]{4,})/g, '$1 ($2');
  // Split high-frequency PDF-glued prepositions/articles/nouns
  out = out
    .replace(/\b(examine)(all)\b/gi, '$1 $2')
    .replace(/\b(during)(a)\b/gi, '$1 $2')
    .replace(/\b(content)(into)\b/gi, '$1 $2')
    .replace(/\b(command)(in)\b/gi, '$1 $2')
    .replace(/\b(conditions)(to)\b/gi, '$1 $2')
    .replace(/\b(along)(which)\b/gi, '$1 $2')
    .replace(/\b(or)(implicitly)\b/gi, '$1 $2')
    .replace(/\b(to)(the)\b/gi, '$1 $2')
    .replace(/\b(individual)(information)\b/gi, '$1 $2')
    .replace(/\b(temporal)(synchronization)\b/gi, '$1 $2')
    .replace(/\b(released)(data)\b/gi, '$1 $2')
    .replace(/\b(currently)(in)\b/gi, '$1 $2')
    .replace(/\b(keys?)(to)\b/gi, '$1 $2')
    .replace(/\b([A-Z])(of|to)\b/g, '$1 $2');
  // Space after a closing quote/paren. Bare ’ and " are left alone: they are also apostrophes/openers.
  out = out
    .replace(/([.!?]["’”)])(?=[A-Za-z])/g, '$1 ')
    .replace(/”(?=[A-Za-z])/g, '” ')
    .replace(/\)(?=[A-Za-z]{2})/g, ') ');
  // Digit->Word and sentence-period boundaries ("16Jose", "steamer.Djemnah")
  out = out.replace(/\S+/g, (tok) => {
    if (/:\/\/|www\.|@|\.(?:com|org|net|edu|gov|ph|io)\b/i.test(tok)) return tok;
    let next = tok;
    if (!/Win32|SHA\d|Base64|UTF-?\d|Int(?:16|32|64)|OAuth2|Log4|\d[KMGT]bps/i.test(next)) {
      next = next.replace(/(\d)(?=[A-Z][a-z]{2})/g, '$1 ');
    }
    // Code member access (System.Linq, Console.WriteLine) and chained abbreviations stay intact
    if (!/Gov\.Gen|^(?:System|Microsoft|Console|Math|Convert|DateTime|String)\.|\.[A-Z][a-z]+[A-Z]|\.[A-Za-z]+\(/.test(next)) {
      next = next.replace(/([a-z]{2}\.)(?=[A-Z][a-z]{2})/g, '$1 ');
    }
    return next;
  });
  // Split glued all-lowercase runs ("objectivesofos"); skips parts of URLs, paths and identifiers
  out = out.replace(/(?<![\p{L}\d_./\\@-])[a-z]{11,}(?![\p{L}\d_/\\@-]|\.[a-z])/gu, splitGluedWord);
  return out;
}

const REAL_HYPHEN_PREFIX_RE =
  /^(?:self|non|pre|post|sub|anti|auto|multi|cross|real|off|on|in|re|co|de|ex|mid|semi|quasi|full|half|low|high|long|short|well|open|read|write|client|server|end|two|one|three|four|five|up|down|out|over|under|inter|intra|meta|micro|macro|hyper|cyber|pseudo|proto|super|ultra|vice|pro|counter)$/i;

export function fixExtractedText(raw) {
  const input = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    // Rejoin words soft-hyphenated across a line break
    .replace(/([a-z]{3,})-\s*\n\s*([a-z]{3,})/g, '$1$2')
    // Repair inline OCR hyphenation splits ("mea- suring" -> "measuring") when joined word is known
    .replace(/\b([a-z]{3,})-\s+([a-z]{3,})\b/g, (m, left, right) => {
      if (REAL_HYPHEN_PREFIX_RE.test(left)) return m;
      return isKnownWord(left + right) ? `${left}${right}` : m;
    })
    // Strip empty/truncated textbook cross-reference notes like "(see Note 26.1 on )"
    .replace(/\s*\(\s*see\s+(?:Note|Section|Figure|Table|Chapter)\s+[\d.]+\s+on\s*\)/gi, '');
  if (!input.trim()) return '';

  const lines = input.split('\n').flatMap((rawLine) => {
    const leading = rawLine.match(/^[ ]+/)?.[0] || '';
    let line = rawLine.trim();
    if (!line) return '';

    // Strip pdf2md Markdown tokens: heading markers, bold and italic wrappers
    line = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/(?<!\w)\*([^\s*][^*]*?[^\s*]?)\*(?!\w)/g, '$1');
    if (!line) return '';
    // Normalize bullet glyphs (including PDF PUA bullets like \uf0b7) to "- "
    line = line.replace(/^[▪■◼●◦•◆►▸»–—\uE000-\uF8FF]\s*/, '- ');
    // Inline PUA bullets carry no text
    line = line.replace(/[\u{E000}-\u{F8FF}]+/gu, ' ');
    // Collapse spaced-out PDF kerning fragments
    line = fixPdfKerningSpacing(line);
    // Split obvious missing spaces at lowercase->Uppercase or punctuation boundaries
    line = splitJoinedBoundaries(line);
    // Collapse internal multiple spaces while preserving leading indentation
    line = line.replace(/[ \t]{2,}/g, ' ').trim();
    // Filter after repair, so kerned text is not mistaken for gibberish
    return isOcrGibberishLine(line) ? [] : `${leading}${line}`;
  });

  // Remove excessive consecutive blank lines (max 1)
  const out = [];
  let prevBlank = false;
  for (const l of lines) {
    if (!l) {
      if (!prevBlank && out.length) out.push('');
      prevBlank = true;
    } else {
      out.push(l);
      prevBlank = false;
    }
  }
  return out.join('\n').trim();
}

const PDF_BULLET_RE =
  /^\s*(?:[▪■◼●◦•◆►▸»\uE000-\uF8FF]|[–—*-]\s|\(?(?:\d{1,2}|[a-zA-Z]|[ivxIVX]{1,4})[.)]\s)/u;
// Terminal punctuation that closes a sentence/line (spec: [.?!:"—])
const PDF_TERMINAL_END_RE = /[.?!:"”—]\s*$/;
// Line endings that leave a clause open: comma, conjunction, preposition, article, auxiliary
const PDF_OPEN_CLAUSE_END_RE =
  /(?:[,;([–-]|\b(?:and|or|but|nor|of|the|a|an|to|in|on|for|with|by|from|as|at|that|which|who|whose|whom|is|are|was|were|be|been|being|into|onto|than|its|their|this|these|those|such|via|about|between|through|over|under|without|within|whether|if|because|while|when|where|so|has|have|had|can|could|will|would|should|may|might|must|not))\s*$/;

const medianOf = (values) => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

function toPositionedItems(items) {
  // Rotated pages (e.g. landscape slides emitted as [0, h, -h, 0, x, y]) run text along Y; rotate
  // every item by the page's dominant text direction so lines are horizontal again.
  const angleVotes = new Map();
  for (const it of items) {
    if (!it?.str || !String(it.str).trim() || !Array.isArray(it.transform)) continue;
    const q = ((Math.round(Math.atan2(it.transform[1] || 0, it.transform[0] || 0) / (Math.PI / 2)) % 4) + 4) % 4;
    angleVotes.set(q, (angleVotes.get(q) || 0) + String(it.str).length);
  }
  const quarter = [...angleVotes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
  const cos = [1, 0, -1, 0][quarter];
  const sin = [0, 1, 0, -1][quarter];

  const positioned = [];
  for (const it of items) {
    const str = it?.str;
    if (!str || !String(str).length) continue;
    const tr = Array.isArray(it.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
    const fontHeight = Math.max(6, Math.hypot(tr[2] || 0, tr[3] || 0) || Math.abs(tr[0]) || 12);
    const e = Number(tr[4]) || 0;
    const f = Number(tr[5]) || 0;
    const x = e * cos + f * sin;
    const y = -e * sin + f * cos;
    const width = Number(it.width) || (String(str).length * fontHeight * 0.45);
    positioned.push({ str: String(str), x, y, width, fontHeight });
  }
  return positioned;
}

/** Groups positioned items (any order) into visual lines, top-to-bottom. */
function groupItemsIntoLines(positioned) {
  // Sort top-to-bottom (higher Y first in PDF coordinates), then left-to-right
  const sorted = [...positioned].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of sorted) {
    const lastLine = lines[lines.length - 1];
    let sameLine = false;
    if (lastLine) {
      const dy = Math.abs(lastLine.y - item.y);
      const bigger = Math.max(lastLine.fontHeight, item.fontHeight);
      // Raised tokens sort first (higher Y), so the superscript may be either side of the pair
      const small = item.fontHeight < lastLine.fontHeight ? item : lastLine.items[0];
      const isSuperscript =
        Math.min(lastLine.fontHeight, item.fontHeight) <= bigger * 0.78 &&
        small.str.trim().length <= 4 &&
        dy <= bigger * 0.75;
      sameLine = dy <= Math.max(4, bigger * 0.45) || isSuperscript;
    }
    if (sameLine) {
      lastLine.items.push(item);
      // The largest glyph defines the line's baseline
      if (item.fontHeight > lastLine.fontHeight) {
        lastLine.y = item.y;
        lastLine.fontHeight = item.fontHeight;
      }
    } else {
      lines.push({ y: item.y, fontHeight: item.fontHeight, items: [item] });
    }
  }
  return lines;
}

/** Joins a line's items left-to-right, inserting spaces only at real horizontal gaps. */
function renderPdfLine(line) {
  line.items.sort((a, b) => a.x - b.x);
  let text = '';
  let prevEnd = null;
  let prevFh = 12;
  for (const it of line.items) {
    if (prevEnd !== null) {
      const gap = it.x - prevEnd;
      const threshold = Math.max(1.0, Math.min(prevFh, it.fontHeight) * 0.12);
      if (gap > threshold && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' ';
    }
    text += it.str;
    prevEnd = it.x + it.width;
    prevFh = it.fontHeight;
  }
  return { minX: line.items[0].x, y: line.y, fontHeight: line.fontHeight, text: text.trim() };
}

function countDistinctRows(ys, tol) {
  const s = [...ys].sort((a, b) => b - a);
  let rows = 0;
  let last = Infinity;
  for (const y of s) {
    if (last - y > tol) rows++;
    last = y;
  }
  return rows;
}

/**
 * Finds a vertical whitespace gutter that splits the page into two columns. A gutter is valid
 * for a Y-band when no item crosses it, the band spans >= 35% of the page's text height, and
 * both sides hold >= 3 Y-distinct lines inside the band.
 */
function findPdfColumnGutter(positioned, medFh) {
  if (positioned.length < 6) return null;
  const left = Math.min(...positioned.map((p) => p.x));
  const right = Math.max(...positioned.map((p) => p.x + p.width));
  const bottom = Math.min(...positioned.map((p) => p.y));
  const top = Math.max(...positioned.map((p) => p.y + p.fontHeight));
  const W = right - left;
  const H = top - bottom;
  if (W <= 0 || H <= 0) return null;
  const pad = Math.max(4, medFh * 0.5);
  const tol = medFh * 0.5;

  const regionsAt = (xg) => {
    const crossing = [];
    for (const it of positioned) if (it.x < xg + pad && it.x + it.width > xg - pad) crossing.push(it.y);
    crossing.sort((a, b) => b - a);
    const bounds = [top + medFh, ...crossing, bottom - medFh];
    const regions = [];
    for (let i = 0; i < bounds.length - 1; i++) {
      const hi = bounds[i];
      const lo = bounds[i + 1];
      if (hi - lo < H * 0.35) continue;
      const leftYs = [];
      const rightYs = [];
      for (const it of positioned) {
        if (it.y > hi - tol || it.y < lo + tol) continue;
        if (it.x + it.width <= xg - pad) leftYs.push(it.y);
        else if (it.x >= xg + pad) rightYs.push(it.y);
      }
      if (countDistinctRows(leftYs, tol) >= 3 && countDistinctRows(rightYs, tol) >= 3) regions.push({ hi, lo });
    }
    return regions;
  };

  const step = Math.max(1, W / 200);
  const scored = [];
  for (let xg = left + W * 0.2; xg <= left + W * 0.8; xg += step) {
    const score = regionsAt(xg).reduce((sum, r) => sum + (r.hi - r.lo), 0);
    scored.push({ xg, score });
  }
  const best = Math.max(0, ...scored.map((s) => s.score));
  if (!best) return null;
  // Centre of the widest contiguous run of near-best gutter positions
  let run = [];
  let bestRun = [];
  for (const s of scored) {
    if (s.score >= best * 0.95) run.push(s.xg);
    else run = [];
    if (run.length > bestRun.length) bestRun = [...run];
  }
  const xg = bestRun[Math.floor(bestRun.length / 2)];
  const regions = regionsAt(xg).sort((a, b) => b.hi - a.hi);
  return regions.length ? { xg, tol, regions } : null;
}

/** Splits items into reading-order sections: full-width bands, then left/right column per region. */
function splitPdfSections(positioned, gutter) {
  if (!gutter) return [{ column: false, items: positioned }];
  const { xg, tol, regions } = gutter;
  const buckets = new Map();
  for (const it of positioned) {
    let key = -1;
    for (let r = 0; r < regions.length; r++) {
      const g = regions[r];
      if (it.y <= g.hi - tol && it.y >= g.lo + tol) {
        key = r * 3 + 1 + (it.x + it.width / 2 < xg ? 0 : 1);
        break;
      }
    }
    if (key < 0) key = regions.filter((g) => it.y < g.lo + tol).length * 3;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(it);
  }
  return [...buckets.keys()]
    .sort((a, b) => a - b)
    .map((key) => ({ column: key % 3 !== 0, items: buckets.get(key) }));
}

const isPdfBulletLine = (text) => PDF_BULLET_RE.test(text);

function isPdfHeadingLine(line, medFh) {
  if (line.fontHeight >= medFh * 1.18) return true;
  const t = line.text.trim();
  const letters = t.replace(/[^A-Za-z]/g, '');
  return letters.length >= 4 && letters === letters.toUpperCase() && t.length <= 80;
}

function shouldMergePdfLines(prev, next, medFh, medGap) {
  const yGap = prev.y - next.y;
  if (yGap <= 0 || yGap > medGap * 1.4) return false;
  if (prev.heading || isPdfBulletLine(next.text) || isPdfHeadingLine(next, medFh)) return false;
  if (next.indent > prev.indent + 1) return false;
  if (PDF_TERMINAL_END_RE.test(prev.text)) return false;
  return /^[a-z]/.test(next.text) || PDF_OPEN_CLAUSE_END_RE.test(prev.text);
}

function joinWrappedPdfText(a, b) {
  if (/[a-z]{3,}-$/.test(a) && /^[a-z]{3,}/.test(b)) return a.slice(0, -1) + b;
  return `${a} ${b}`;
}

/** Merges wrapped sentence lines within one column/section. */
function reflowPdfLines(lines, medFh, medGap) {
  const out = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (prev && shouldMergePdfLines(prev, line, medFh, medGap)) {
      prev.text = joinWrappedPdfText(prev.text, line.text);
      prev.y = line.y;
    } else {
      out.push({ ...line, heading: isPdfHeadingLine(line, medFh) });
    }
  }
  return out;
}

/** Footnote markers after punctuation ("model,* classifies") and line-end soft hyphens. */
function cleanPdfLineArtifacts(text) {
  return text
    .replace(/([.,;])\s?[*†‡]+(?=\s|$)/g, '$1')
    .replace(/([a-z]{3,})-\s+(?!(?:and|or|nor|to)\b)([a-z]{3,})/g, '$1$2');
}

/**
 * In-house PDF layout scanner: groups PDF.js textContent.items into visual lines, detects a
 * Y-verified two-column gutter (full-width bands in Y order, left column before right),
 * reflows wrapped sentence lines, strips footnote markers and joins soft hyphens.
 */
export function groupPdfTextItems(items = []) {
  if (!Array.isArray(items) || !items.length) return '';
  const positioned = toPositionedItems(items);
  if (!positioned.length) return '';

  const medFh = medianOf(positioned.map((p) => p.fontHeight)) || 12;
  const sections = splitPdfSections(positioned, findPdfColumnGutter(positioned, medFh)).map((section) => ({
    ...section,
    lines: groupItemsIntoLines(section.items).map(renderPdfLine).filter((l) => l.text.length > 0),
  }));
  const allLines = sections.flatMap((s) => s.lines);
  if (!allLines.length) return '';

  const baseXOf = (lines) => {
    const bodyX = lines.filter((l) => l.text.length >= 6).map((l) => l.minX);
    return bodyX.length >= 3 ? tenthPercentile(bodyX) : Math.min(...lines.map((l) => l.minX));
  };
  const fullLines = sections.filter((s) => !s.column).flatMap((s) => s.lines);
  const fullBaseX = fullLines.length ? baseXOf(fullLines) : 0;

  const gaps = [];
  for (const s of sections) {
    for (let i = 1; i < s.lines.length; i++) {
      const g = s.lines[i - 1].y - s.lines[i].y;
      if (g > 0 && g <= medFh * 4) gaps.push(g);
    }
  }
  const medGap = medianOf(gaps) || medFh * 1.2;

  const rawLines = [];
  for (const s of sections) {
    if (!s.lines.length) continue;
    const baseX = s.column ? baseXOf(s.lines) : fullBaseX;
    const withIndent = s.lines.map((l) => {
      const delta = Math.max(0, l.minX - baseX);
      return { ...l, indent: delta < 12 ? 0 : Math.min(4, Math.round(delta / 22)) };
    });
    for (const l of reflowPdfLines(withIndent, medFh, medGap)) {
      rawLines.push(`${'  '.repeat(l.indent)}${cleanPdfLineArtifacts(l.text)}`);
    }
  }

  return fixExtractedText(rawLines.join('\n'));
}

function tenthPercentile(values) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.1)];
}

const OCR_BULLET_RE = /^[•▪■◼●◦◆►▸»–—*-]$/;

const unionBox = (boxes) => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});

const yOverlaps = (a, b) =>
  Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.5;

function makeSegment(words, text = words.map((w) => w.text.trim()).join(' ')) {
  return { words, text: text.trim(), bbox: unionBox(words.map((w) => w.bbox)) };
}

/** Cleans one Tesseract line; returns null when it should be dropped. */
function cleanOcrLine(line) {
  if (line.confidence < 45) return null;
  let words = (line.words || []).filter((w) => w.text?.trim() && w.bbox);
  const height = line.bbox ? line.bbox.y1 - line.bbox.y0 : 0;
  const isStray = (w, gap) => w.confidence < 35 && gap > height * 1.5;
  while (words.length > 1 && isStray(words[0], words[1].bbox.x0 - words[0].bbox.x1)) words = words.slice(1);
  while (words.length > 1 && isStray(words.at(-1), words.at(-1).bbox.x0 - words.at(-2).bbox.x1)) {
    words = words.slice(0, -1);
  }
  let cleaned;
  if (words.length) cleaned = makeSegment(words);
  else if (line.bbox && line.text?.trim()) cleaned = { words: [], text: line.text.trim(), bbox: line.bbox };
  else return null;
  return isOcrGibberishLine(cleaned.text) ? null : cleaned;
}

/** Splits a line at wide gaps, so columns/cells that Tesseract merged can be separated. */
function splitAtWideGaps(line) {
  if (line.words.length < 2) return [line];
  const height = line.bbox.y1 - line.bbox.y0;
  const groups = [[line.words[0]]];
  for (let i = 1; i < line.words.length; i++) {
    if (line.words[i].bbox.x0 - line.words[i - 1].bbox.x1 > height * 2.5) groups.push([]);
    groups.at(-1).push(line.words[i]);
  }
  return groups.length === 1 ? [line] : groups.map((g) => makeSegment(g));
}

function indentColumn(lines) {
  if (!lines.length) return [];
  const heights = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const medianHeight = Math.max(1, heights[Math.floor(heights.length / 2)]);
  const items = lines.map((l) => {
    // Indentation is measured from the text, not the bullet glyph
    if (l.words.length > 1 && OCR_BULLET_RE.test(l.words[0].text.trim())) {
      const rest = makeSegment(l.words.slice(1));
      return { x0: rest.bbox.x0, text: `- ${rest.text}` };
    }
    return { x0: l.bbox.x0, text: l.text };
  });
  const baseX = tenthPercentile(items.map((i) => i.x0));
  return items.map((i) => {
    const delta = (i.x0 - baseX) / medianHeight;
    const level = delta < 1 ? 0 : Math.min(4, Math.round(delta / 1.8));
    return `${'  '.repeat(level)}${i.text}`;
  });
}

/** Returns [above, left, right, below] when the segments form a real two-column region, else null. */
function findTwoColumns(segments) {
  const content = unionBox(segments.map((s) => s.bbox));
  const candidates = [...new Set(segments.map((s) => s.bbox.x0))].sort((a, b) => a - b);
  for (const edge of candidates) {
    const right = segments.filter((s) => s.bbox.x0 >= edge);
    const left = segments.filter((s) => s.bbox.x1 < edge);
    const pairedLeft = left.filter((l) => right.some((r) => yOverlaps(l.bbox, r.bbox)));
    const pairedRight = right.filter((r) => left.some((l) => yOverlaps(l.bbox, r.bbox)));
    if (pairedLeft.length < 3 || pairedRight.length < 3) continue;
    const paired = unionBox([...pairedLeft, ...pairedRight].map((s) => s.bbox));
    if (paired.y1 - paired.y0 < (content.y1 - content.y0) * 0.35) continue;
    // Unpaired or full-width lines (titles, footers) may sit above or below the columns, never inside
    const pairedSet = new Set([...pairedLeft, ...pairedRight]);
    const others = segments.filter((s) => !pairedSet.has(s));
    const above = others.filter((s) => s.bbox.y1 <= paired.y0);
    const below = others.filter((s) => s.bbox.y0 >= paired.y1);
    if (above.length + below.length !== others.length) continue;
    // Require visible whitespace, not merely touching boxes
    const gutter = Math.min(...pairedRight.map((s) => s.bbox.x0)) - Math.max(...pairedLeft.map((s) => s.bbox.x1));
    const height = pairedLeft[0].bbox.y1 - pairedLeft[0].bbox.y0;
    if (gutter < height) continue;
    return [above, pairedLeft, pairedRight, below];
  }
  return null;
}

/**
 * Rebuilds reading order and indentation from Tesseract output
 * (v6/v7 data.blocks, v5 data.lines, or plain data.text).
 */
export function reconstructOcrLayout(data) {
  let rawLines = (data?.blocks || []).flatMap((b) =>
    (b.paragraphs || []).flatMap((p) => p.lines || [])
  );
  if (!rawLines.length) rawLines = data?.lines || [];
  if (!rawLines.length) {
    return String(data?.text || '')
      .split('\n')
      .filter((l) => !isOcrGibberishLine(l))
      .join('\n')
      .trim();
  }

  const lines = rawLines
    .map(cleanOcrLine)
    .filter(Boolean)
    .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
  if (!lines.length) return '';
  const segments = lines.flatMap(splitAtWideGaps);

  const rows = [];
  for (const s of segments) {
    const row = rows.find((r) => yOverlaps(r[0].bbox, s.bbox));
    if (row) row.push(s);
    else rows.push([s]);
  }
  // Tables (3+ cells sharing rows) keep row order
  if (rows.filter((r) => r.length >= 3).length >= 2) {
    return rows
      .map((r) => r.sort((a, b) => a.bbox.x0 - b.bbox.x0).map((s) => s.text).join(' | '))
      .join('\n');
  }

  const columns = findTwoColumns(segments);
  return (columns || [lines]).flatMap(indentColumn).join('\n');
}
