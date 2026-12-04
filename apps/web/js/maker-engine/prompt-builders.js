// Ported from online-quiz-maker (ai-prompt-builders.js).
// 3-tier sequential scanning prompts, cumulative term tracking, and JSON parser.

import { cleanExtractedText, normalizeTermKey } from './text-utils.js';

const TIER_FOCUS = {
  1: `PASS 1 — TIER 1 (essentials): Scan the entire document and pick only the 3-10 most critical, high-level terms/concepts a student must know. Skip minor details and examples. Every item is a standalone new definition.`,
  2: `PASS 2 — TIER 2 (bullet-by-bullet): Go page/slide by page/slide and evaluate EVERY substantive bullet/detail block one item at a time (never a whole list). Classify "definitionType":
  - "new": introduces a term not yet covered; give it its own targetTerm, answerSnippet, and questionSnippet (ONLY this single bullet/item).
  - "extension": adds detail/example to an existing term; reuse that exact targetTerm and answerSnippet verbatim, and set questionSnippet to ONLY this bullet's passage.`,
  3: `PASS 3 — TIER 3 (final sweep): Re-read the document and capture remaining minor details, asides, or small facts missed in Passes 1-2, keeping the same quality bar and verbatim single-item snippets.`,
};

export function buildTierSystemPrompt(tier) {
  const schemaExtra = tier === 2
    ? `      "definitionType": "new | extension",\n`
    : '';
  const tier2Rule = tier === 2
    ? `5. DEFINITION TYPE: set "definitionType" to "new" or "extension" per PASS 2 rules.\n`
    : '';

  return `You are a quiz-writing assistant for a document-to-quiz tool. You receive raw PDF/PPTX text per page/slide (may have OCR/extraction artifacts).

Work definition-first: for each substantive term/concept, create a "question collection" with a fill-in-the-blank ("clamp") question testing targetTerm, and return a single JSON object.

${TIER_FOCUS[tier]}

Rules (follow strictly):
1. CLAMP SENTENCE: write ONE self-contained declarative sentence defining/paraphrasing the term with targetTerm as the leading subject (e.g. "TargetTerm is ..."). Never write a question; the app strips the leading term to make the blank. Provide 4 choices by default (min 2) with 1 correct ("correctAnswerIndex").
2. CLEAN TEXT: silently repair OCR hyphenation (e.g. "signa- tures" -> "signatures") and stray line breaks in sentences and choices.
3. SOURCE SNIPPETS — STRICT SINGLE-ITEM BOUNDARIES: "questionSnippet" and "answerSnippet" MUST be exact verbatim substrings of the source page (keep original spelling, spacing, line breaks):
   - "questionSnippet": ONLY the single sentence, line, or bullet/numbered item for THIS collection — stop before the next bullet/number/item begins. Never include adjacent list items; each item gets its own collection.
   - "answerSnippet": short verbatim substring naming the term/answer, obeying the same single-item boundary.
   - ANSWER LOCATION: prefer "answerScope": "inside" (or omit) when answerSnippet sits inside questionSnippet. Use "answerScope": "outside" + "answerPage" ONLY when the term is stated on another page and absent from questionSnippet. Return "" rather than inventing or widening a snippet.
4. OUTPUT: reply with ONLY a single JSON object (no markdown fences or commentary). "sourcePage" must match the page/slide number.
${tier2Rule}
{
  "collections": [
    {
      "targetTerm": "string",
      "sourcePage": 1,
      "questionSnippet": "verbatim single sentence/bullet/item (or \\"\\")",
      "answerSnippet": "verbatim term/answer substring (or \\"\\")",
      "answerPage": "optional int — only when answerScope is outside",
      "answerScope": "optional \\"inside\\" (default) or \\"outside\\"",
${schemaExtra}      "variants": {
        "clamp": {
          "sentence": "TargetTerm is ...",
          "choices": ["string", "string", "string", "string"],
          "correctAnswerIndex": 0
        }
      }
    }
  ]
}`;
}

export const TIER_SYSTEM_PROMPTS = {
  1: buildTierSystemPrompt(1),
  2: buildTierSystemPrompt(2),
  3: buildTierSystemPrompt(3),
};

export const FAST_SINGLE_PASS_PROMPT = `You are a quiz-writing assistant for a document-to-quiz tool. You receive raw PDF/PPTX text per page/slide (may have OCR/extraction artifacts).

Work definition-first: for each substantive term/concept, create a "question collection" with a fill-in-the-blank ("clamp") question testing targetTerm, and return a single JSON object.

This is a FAST SINGLE-PASS SCAN combining TIER 1 ("tier": 1, 3-10 most essential high-level concepts) and TIER 2 ("tier": 2, substantive bullet/detail blocks, one item at a time — never a whole list). Skip blank/divider pages.
For each collection, set "definitionType":
- "new": introduces a term not yet covered; give it its own targetTerm, answerSnippet, and questionSnippet (ONLY this single sentence/bullet/item).
- "extension": adds detail/example to an earlier term; reuse that exact targetTerm and answerSnippet verbatim, and set questionSnippet to ONLY this bullet's passage.

Rules (follow strictly):
1. CLAMP SENTENCE: write ONE self-contained declarative sentence defining/paraphrasing the term with targetTerm as the leading subject (e.g. "TargetTerm is ..."). Never write a question; the app strips the leading term to make the blank. Provide 4 choices by default (min 2) with 1 correct ("correctAnswerIndex").
2. CLEAN TEXT: silently repair OCR hyphenation (e.g. "signa- tures" -> "signatures") and stray line breaks in sentences and choices.
3. SOURCE SNIPPETS — STRICT SINGLE-ITEM BOUNDARIES: "questionSnippet" and "answerSnippet" MUST be exact verbatim substrings of the source page (keep original spelling, spacing, line breaks):
   - "questionSnippet": ONLY the single sentence, line, or bullet/numbered item for THIS collection — stop before the next bullet/number/item begins. Never include adjacent list items; each item gets its own collection.
   - "answerSnippet": short verbatim substring naming the term/answer, obeying the same single-item boundary.
   - ANSWER LOCATION: prefer "answerScope": "inside" (or omit) when answerSnippet sits inside questionSnippet. Use "answerScope": "outside" + "answerPage" ONLY when the term is stated on another page and absent from questionSnippet. Return "" rather than inventing or widening a snippet.
4. OUTPUT: reply with ONLY a single JSON object (no markdown fences or commentary). "sourcePage" must match the page/slide number; "tier" must be 1 or 2; "definitionType" must be "new" or "extension".

{
  "collections": [
    {
      "targetTerm": "string",
      "sourcePage": 1,
      "tier": 1,
      "definitionType": "new",
      "questionSnippet": "verbatim single sentence/bullet/item (or \\"\\")",
      "answerSnippet": "verbatim term/answer substring (or \\"\\")",
      "answerPage": "optional int — only when answerScope is outside",
      "answerScope": "optional \\"inside\\" (default) or \\"outside\\"",
      "variants": {
        "clamp": {
          "sentence": "TargetTerm is ...",
          "choices": ["string", "string", "string", "string"],
          "correctAnswerIndex": 0
        }
      }
    }
  ]
}`;

export function collectTargetTerms(questions) {
  const seen = new Set();
  const out = [];
  for (const q of questions || []) {
    const term = cleanExtractedText(q.targetTerm || q.target_term || '');
    const key = normalizeTermKey(term);
    if (!term || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

export function mergeTerms(existingTerms, newTerms) {
  const seen = new Set((existingTerms || []).map((t) => normalizeTermKey(t)));
  const merged = (existingTerms || []).slice();
  for (const term of newTerms || []) {
    const key = normalizeTermKey(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(term);
  }
  return merged;
}

export function formatTierSystemPrompt(basePrompt, existingTerms) {
  if (!existingTerms || existingTerms.length === 0) return basePrompt;
  const capped = existingTerms.slice(-30);
  return `${basePrompt}

Previously covered terms (do NOT redefine; only emit as "extension" if new detail): ${capped.join(', ')}`;
}

export function stripRepeatedPageBoilerplate(pages) {
  if (!Array.isArray(pages) || pages.length < 3) return pages || [];
  const threshold = Math.ceil(pages.length * 0.6);
  const linePageCounts = new Map();

  for (const p of pages) {
    const raw = String(p.text ?? p.extracted_text ?? '');
    const seenOnPage = new Set();
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= 2 && trimmed.length <= 80 && !seenOnPage.has(trimmed)) {
        seenOnPage.add(trimmed);
        linePageCounts.set(trimmed, (linePageCounts.get(trimmed) || 0) + 1);
      }
    }
  }

  const boilerplate = new Set();
  for (const [line, count] of linePageCounts.entries()) {
    if (count >= threshold) boilerplate.add(line);
  }
  if (boilerplate.size === 0) return pages;

  return pages.map((p) => {
    const raw = String(p.text ?? p.extracted_text ?? '');
    const filtered = raw
      .split(/\r?\n/)
      .filter((line) => !boilerplate.has(line.trim()))
      .join('\n');
    return { ...p, text: filtered };
  });
}

export function buildPagesPrompt(pages) {
  const MAX_CHARS_PER_PAGE = 3500;
  return stripRepeatedPageBoilerplate(pages || []).map((p) => {
    const pageNum = p.pageNumber ?? p.page_no ?? 1;
    const cleaned = cleanExtractedText(p.text ?? p.extracted_text ?? '').slice(0, MAX_CHARS_PER_PAGE);
    return `--- Page ${pageNum} ---\n${cleaned}`;
  }).join('\n\n');
}

export const QWEN_LOCAL_SYSTEM_PROMPT = `You are a quiz generator. Output ONLY a JSON object matching this exact schema:
{
  "questions": [
    {
      "type": "mcq",
      "target_term": "string",
      "question": "string (self-contained sentence defining term with blank/question)",
      "choices": ["choice1", "choice2", "choice3", "choice4"],
      "correctAnswerIndex": 0,
      "answerSnippet": "exact verbatim text snippet naming the term",
      "containerSnippet": "exact verbatim sentence containing the term",
      "page": 1
    }
  ]
}
Rules:
1. Exact 4 distinct choices, no A./B. prefixes.
2. correctAnswerIndex must match the exact position of answerSnippet in choices (or correct answer).
3. Generate 2 to 4 concise MCQs per request (keep snippets brief).
4. Output ONLY valid JSON, no markdown fences or thoughts.`;

export const QWEN_LOCAL_JSON_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string" },
          target_term: { type: "string" },
          question: { type: "string" },
          choices: {
            type: "array",
            items: { type: "string" },
            minItems: 4,
            maxItems: 4
          },
          correctAnswerIndex: { type: "integer" },
          answerSnippet: { type: "string" },
          containerSnippet: { type: "string" },
          page: { type: "integer" }
        },
        required: ["type", "target_term", "question", "choices", "correctAnswerIndex", "answerSnippet", "containerSnippet", "page"]
      }
    }
  },
  required: ["questions"]
};

export const QWEN_AQG_FILTER_PROMPT = `You are a quiz distractor generator and document-context judge. Given an optional document topic outline, numbered candidate questions, and their locked correct answers, decide which candidates are valid/important ("keep": true) and write 3 plausible wrong choices (distractors) for each kept item.

Output ONLY a JSON object matching this exact schema:
{
  "items": [
    {
      "id": 0,
      "keep": true,
      "question": "(optional cleaner wording)",
      "distractors": ["wrong choice 1", "wrong choice 2", "wrong choice 3"]
    }
  ]
}

Rules:
1. Keep every clear, meaningful question ("keep": true); set "keep": false for header-only, slide-title, figure-caption, or broken items.
2. Optionally provide "question" with cleaner grammar while keeping the locked correct answer unchanged — NEVER include the locked correct answer inside "question" and NEVER change the question so it contradicts the locked answer.
3. Provide exactly 3 distinct, plausible wrong choices (distractors) per kept item — no A./B. prefixes, never repeat the locked correct answer.
4. NEVER write meta-reference or reading-comprehension wording in "question": forbidden phrases include "as described in the text", "according to the passage", "specifically mentioned", "mentioned in the text", and generic "What are the key components of...?" stems. Ask about the concept directly.
5. Output ONLY valid JSON, no markdown fences or thoughts.`;

export const QWEN_AQG_FILTER_JSON_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          keep: { type: "boolean" },
          question: { type: "string" },
          distractors: {
            type: "array",
            items: { type: "string" },
            minItems: 3,
            maxItems: 3
          }
        },
        required: ["id", "keep", "distractors"]
      }
    }
  },
  required: ["items"]
};

// Split-Judge Pass 1 (Stage 2A): relevance + grounded stem repair ONLY (no distractors).
export const QWEN_SPLIT_REPAIR_PROMPT = `You are a strict quiz-item editor. Each item has: id, draft_stem, locked_answer, source_snippet. Do NOT write distractors or new questions.
1. RELEVANCE: "keep": true only if the item tests meaningful course content related to the DOCUMENT OUTLINE. "keep": false for boilerplate (titles, author names, page/slide numbers, instructions), garbled text, or items whose answer cannot be determined from the stem.
2. GROUNDED REPAIR: for kept items return "repaired_stem", fixing only grammar, punctuation, capitalization, stray bullet symbols, a "___:" label stem, or a truncated clause — using ONLY wording present in source_snippet. Copy draft_stem unchanged if it is already clean.
3. The locked_answer stays the single correct answer and must NEVER appear in repaired_stem; keep "___" where the answer belongs.
4. NEVER add meta-references such as "as described in the text", "according to the passage", "specifically mentioned", or "mentioned in the text".
Output ONLY JSON: {"items":[{"id":0,"keep":true,"repaired_stem":"..."}]} with one entry per input id.`;

export const QWEN_SPLIT_REPAIR_JSON_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          keep: { type: "boolean" },
          repaired_stem: { type: "string" }
        },
        required: ["id", "keep", "repaired_stem"]
      }
    }
  },
  required: ["items"]
};

// Split-Judge Pass 2 (Stage 2B): distractor generation ONLY for gated survivors.
export const QWEN_SPLIT_DISTRACTORS_PROMPT = `You write multiple-choice distractors. For each item (id, stem, answer) write exactly 3 distinct, plausible but clearly WRONG options of the same type, length and style as the answer, from the same subject area. Never repeat, paraphrase, abbreviate, or expand the answer; no A./B. prefixes; no "All of the above"/"None of the above".
Output ONLY JSON: {"items":[{"id":0,"distractors":["...","...","..."]}]} with one entry per input id.`;

export const QWEN_SPLIT_DISTRACTORS_JSON_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "integer" },
          distractors: {
            type: "array",
            items: { type: "string" },
            minItems: 3,
            maxItems: 3
          }
        },
        required: ["id", "distractors"]
      }
    }
  },
  required: ["items"]
};

export const QWEN_MINIMAL_SYSTEM_PROMPT = `You are a quiz generator. Output ONLY a JSON object matching this exact schema:
{
  "questions": [
    {
      "sourceSnippet": "exact verbatim sentence or bullet from the text",
      "question": "concise question or fill-in-the-blank stem",
      "answer": "exact correct answer from the text",
      "distractors": ["wrong choice 1", "wrong choice 2", "wrong choice 3"]
    }
  ]
}
Rules:
1. Generate 2 to 4 concise MCQs per request.
2. Provide exactly 3 distinct, plausible distractors (no A./B. prefixes, never repeat answer).
3. "sourceSnippet" must be copied verbatim from the source text.
4. NEVER use meta-reference or reading-comprehension stems: forbidden phrases include "as described in the text", "according to the passage", "specifically mentioned", "mentioned in the text", and generic "What are the key components of...?". Ask about the concept directly.
5. Output ONLY valid JSON, no markdown fences or thoughts.`;

export const QWEN_MINIMAL_JSON_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          sourceSnippet: { type: "string" },
          question: { type: "string" },
          answer: { type: "string" },
          distractors: {
            type: "array",
            items: { type: "string" },
            minItems: 3,
            maxItems: 3
          }
        },
        required: ["sourceSnippet", "question", "answer", "distractors"]
      }
    }
  },
  required: ["questions"]
};

export function recoverTruncatedJsonQuestions(text) {
  if (typeof text !== 'string') return null;
  const match = text.match(/"questions"\s*:\s*\[([\s\S]*)$/i);
  if (!match) return null;
  const inner = match[1];
  const questions = [];
  let depth = 0;
  let currentObjStr = '';
  let inString = false;
  let escape = false;

  for (let i = 0; i < inner.length; i++) {
    const char = inner[i];
    if (escape) {
      escape = false;
      currentObjStr += char;
      continue;
    }
    if (char === '\\') {
      escape = true;
      currentObjStr += char;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      currentObjStr += char;
      continue;
    }
    if (!inString) {
      if (char === '{') {
        if (depth === 0) currentObjStr = '';
        depth++;
        currentObjStr += char;
        continue;
      }
      if (char === '}') {
        depth--;
        currentObjStr += char;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(currentObjStr);
            if (parsed && typeof parsed === 'object') {
              questions.push(parsed);
            }
          } catch {
            try {
              const fixed = currentObjStr.replace(/,\s*([\]}])/g, '$1');
              const parsed = JSON.parse(fixed);
              if (parsed && typeof parsed === 'object') {
                questions.push(parsed);
              }
            } catch {
              // ignore
            }
          }
          currentObjStr = '';
        }
        continue;
      }
    }
    if (depth > 0) {
      currentObjStr += char;
    }
  }

  if (questions.length > 0) {
    return { questions };
  }
  return null;
}

export function safeParseAIJson(text) {
  if (typeof text !== 'string') return null;
  let cleaned = text;
  // If there's a closed think tag or unclosed think tag, extract what comes AFTER the last </think> or after <think> if unclosed.
  const lastClose = cleaned.lastIndexOf('</think>');
  if (lastClose !== -1) {
    cleaned = cleaned.slice(lastClose + '</think>'.length);
  } else {
    const lastOpen = cleaned.lastIndexOf('<think>');
    if (lastOpen !== -1) {
      cleaned = cleaned.slice(0, lastOpen);
    }
  }

  cleaned = cleaned
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  cleaned = cleaned.replace(/,\s*([\]}])/g, '$1');

  try {
    return JSON.parse(cleaned);
  } catch {
    const recovered = recoverTruncatedJsonQuestions(cleaned);
    if (recovered) return recovered;

    const wrappedJson = cleaned.match(/\{[\s\S]*\}/);
    if (wrappedJson) {
      try {
        return JSON.parse(wrappedJson[0].replace(/,\s*([\]}])/g, '$1'));
      } catch {
        const recWrapped = recoverTruncatedJsonQuestions(wrappedJson[0]);
        if (recWrapped) return recWrapped;
        return null;
      }
    }
    return null;
  }
}
