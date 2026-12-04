// Deterministic AQG with Natural Language Indicators (Stage 1).
// Extracts grounded candidate facts, locked answers, snippets, and draft stems
// before Qwen (Stage 2) validates relevance and generates distractors.

import { fixExtractedText } from './text-fixer.js';
import { deriveBlankStem, deriveTargetTerm } from './maker-utils.js';

const BOILERPLATE_LINE_RE = /^(?:Copyright\s*©.*|Slide\s+\d+\s*[-–]\s*\d+|Page\s+\d+(?:\s+of\s+\d+)?)$/i;

function stripBoilerplate(text) {
  return fixExtractedText(text)
    .split('\n')
    .filter((l) => l.trim() && !BOILERPLATE_LINE_RE.test(l.trim()))
    .join('\n');
}

function splitSentences(text) {
  return text
    .replace(/\n+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20 && s.length <= 360);
}

function makeCandidate({
  indicator,
  pageNo,
  targetTerm,
  sourceSnippet,
  questionSnippet,
  answerSnippet,
  draftStem,
  tier = 1,
  peerTerms = [],
}) {
  const cleanTarget = deriveTargetTerm(targetTerm);
  const cleanAnswer = deriveTargetTerm(answerSnippet);
  if (!cleanTarget || !cleanAnswer || cleanTarget.length < 2 || cleanAnswer.length < 2) return null;
  const stem = draftStem || deriveBlankStem(questionSnippet, cleanAnswer) || `What ${indicator === 'causal' ? 'does' : 'is'} ${cleanTarget}?`;
  return {
    indicator,
    source_page: pageNo,
    target_term: cleanTarget,
    source_snippet: sourceSnippet,
    question_snippet: questionSnippet,
    answer_snippet: cleanAnswer,
    correct_answer: cleanAnswer,
    draft_stem: stem,
    tier,
    peer_terms: peerTerms,
  };
}

/**
 * Extracts deterministic NL-indicator candidates from source_pages.
 */
export function extractNlCandidates(pages = [], { maxCandidates = 20 } = {}) {
  const candidates = [];
  const seenKeys = new Set();

  const pushUnique = (cand) => {
    if (!cand || candidates.length >= maxCandidates) return;
    const key = `${cand.source_page}:${cand.target_term.toLowerCase()}:${cand.correct_answer.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    candidates.push(cand);
  };

  for (const page of pages) {
    if (candidates.length >= maxCandidates) break;
    const pageNo = Number(page.page_no || page.pageNumber || 1);
    const cleaned = stripBoilerplate(page.extracted_text || page.text || '');
    if (!cleaned) continue;

    // 1. Enumeration / List indicator: heading followed by >=2 bullet lines
    const lines = cleaned.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const heading = lines[i].replace(/^-\s+/, '').trim();
      if (!heading || lines[i].startsWith('- ')) continue;
      if (!/\b(types|measures|components|examples|principles|controls|layers|steps|categories|methods)\b/i.test(heading)) {
        continue;
      }
      const bullets = [];
      let j = i + 1;
      while (j < lines.length && lines[j].startsWith('- ')) {
        const b = lines[j].slice(2).trim();
        if (b.length >= 2 && b.length <= 80) bullets.push(b);
        j += 1;
      }
      if (bullets.length >= 2) {
        const snippet = [heading, ...bullets.map((b) => `- ${b}`)].join('\n');
        const answer = bullets[0];
        pushUnique(makeCandidate({
          indicator: 'enumeration',
          pageNo,
          targetTerm: heading,
          sourceSnippet: snippet,
          questionSnippet: heading,
          answerSnippet: answer,
          draftStem: `Which of the following is one of the ${heading.replace(/^types of\s+/i, '').toLowerCase()}?`,
          tier: 1,
          peerTerms: bullets.slice(1),
        }));
      }
    }

    // 2. Sentence-level NL indicators
    const sentences = splitSentences(cleaned);
    for (const sent of sentences) {
      if (candidates.length >= maxCandidates) break;

      // Definition: "X is a/an/the Y" | "X refers to Y" | "X is defined as Y" | "X converts A into B"
      const convMatch = /^([A-Z][A-Za-z0-9\s-]{2,45}?)\s+converts\s+(.{3,60}?)\s+into\s+([^.,;]{3,60})/i.exec(sent);
      if (convMatch) {
        const [, subj, , obj] = convMatch;
        const cand = makeCandidate({
          indicator: 'definition',
          pageNo,
          targetTerm: subj,
          sourceSnippet: sent,
          questionSnippet: sent,
          answerSnippet: obj,
          draftStem: deriveBlankStem(sent, obj) || `What does ${subj.trim()} convert data into?`,
          tier: 1,
        });
        pushUnique(cand);
        continue;
      }

      const defMatch = /^([A-Z][A-Za-z0-9\s-]{2,45}?)\s+(?:is defined as|refers to|is an?|is the)\s+([^.,;]{4,90})/i.exec(sent);
      if (defMatch) {
        const [, subj, pred] = defMatch;
        pushUnique(makeCandidate({
          indicator: 'definition',
          pageNo,
          targetTerm: subj,
          sourceSnippet: sent,
          questionSnippet: sent,
          answerSnippet: pred,
          draftStem: deriveBlankStem(sent, pred) || `What is ${subj.trim()}?`,
          tier: 1,
        }));
        continue;
      }

      // Causal / Purpose: "X is used to Y" | "X prevents Y" | "X protects Y" | "X ensures Y"
      const causalMatch = /^([A-Z][A-Za-z0-9\s-]{2,45}?)\s+(?:is used to|prevents|protects|ensures|allows)\s+([^.,;]{4,90})/i.exec(sent);
      if (causalMatch) {
        const [, subj] = causalMatch;
        pushUnique(makeCandidate({
          indicator: 'causal',
          pageNo,
          targetTerm: subj,
          sourceSnippet: sent,
          questionSnippet: sent,
          answerSnippet: subj,
          draftStem: deriveBlankStem(sent, subj) || `Which mechanism ${sent.slice(subj.length).trim().replace(/\.$/, '')}?`,
          tier: 2,
        }));
        continue;
      }

      // Role / Contrast: "X works as part of Y" | "Unlike X, Y ..."
      const roleMatch = /^([A-Z][A-Za-z0-9\s-]{2,45}?)\s+works as part of\s+([^.,;]{4,90})/i.exec(sent);
      if (roleMatch) {
        const [, subj, role] = roleMatch;
        pushUnique(makeCandidate({
          indicator: 'role',
          pageNo,
          targetTerm: subj,
          sourceSnippet: sent,
          questionSnippet: sent,
          answerSnippet: role,
          draftStem: deriveBlankStem(sent, role) || `What does ${subj.trim()} work as part of?`,
          tier: 2,
        }));
      }
    }
  }

  return candidates;
}
