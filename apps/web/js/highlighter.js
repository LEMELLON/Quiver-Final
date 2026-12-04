// Grounding & Standalone Highlighter for Pane 2 (#docTextContainer) and selectable stages.
// Normalizes whitespace/punctuation so PDF/PPTX extraction drift still matches cleanly.

const BLOCK_TAGS = new Set([
  'P', 'LI', 'DIV', 'TR', 'TD', 'TH', 'TABLE', 'UL', 'OL', 'BR',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE',
]);

export function normalizeText(str) {
  return String(str || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getBlockAncestor(node, container) {
  let el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
  while (el && el !== container) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
    el = el.parentElement;
  }
  return container;
}

/**
 * Walks all text nodes under `container`, building a whitespace-normalized string
 * and a parallel array mapping each normalized character index back to `{ node, offset }`.
 */
export function buildNormalizedIndex(container) {
  const chars = [];
  const map = [];
  let lastWasSpace = true;
  let lastBlock = null;
  let first = true;

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
  let node;
  while ((node = walker.nextNode())) {
    const val = node.nodeValue;
    if (!val) continue;
    const block = getBlockAncestor(node, container);
    if (!first && block !== lastBlock && !lastWasSpace) {
      chars.push(' ');
      map.push({ node, offset: 0 });
      lastWasSpace = true;
    }
    first = false;
    lastBlock = block;

    for (let i = 0; i < val.length; i++) {
      const ch = val[i];
      if (/\s/.test(ch)) {
        if (!lastWasSpace) {
          chars.push(' ');
          map.push({ node, offset: i });
          lastWasSpace = true;
        }
      } else {
        chars.push(ch);
        map.push({ node, offset: i });
        lastWasSpace = false;
      }
    }
  }

  // Trim trailing synthetic space
  while (chars.length && chars[chars.length - 1] === ' ') {
    chars.pop();
    map.pop();
  }

  return { text: chars.join(''), map };
}

/**
 * Finds the start/end normalized indices for `snippet` inside `normText`.
 * Falls back to case-insensitive and punctuation-relaxed search if exact fails.
 */
function findSnippetSpan(normText, snippet) {
  const needle = normalizeText(snippet);
  if (!needle || needle.length < 2) return null;

  let idx = normText.indexOf(needle);
  if (idx !== -1) return { start: idx, end: idx + needle.length };

  const lowerHay = normText.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  idx = lowerHay.indexOf(lowerNeedle);
  if (idx !== -1) return { start: idx, end: idx + lowerNeedle.length };

  // Punctuation-relaxed fallback (maps stripped indices back to normText indices)
  const hayChars = [];
  const hayMap = [];
  let lastSpace = true;
  for (let i = 0; i < lowerHay.length; i++) {
    const ch = lowerHay[i];
    if (/[\p{L}\p{N}]/u.test(ch)) {
      hayChars.push(ch);
      hayMap.push(i);
      lastSpace = false;
    } else if (!lastSpace && hayChars.length) {
      hayChars.push(' ');
      hayMap.push(i);
      lastSpace = true;
    }
  }
  const strippedHay = hayChars.join('').trimEnd();
  const strippedNeedle = lowerNeedle
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (strippedNeedle.length < 2) return null;

  const sIdx = strippedHay.indexOf(strippedNeedle);
  if (sIdx !== -1 && hayMap[sIdx] != null && hayMap[sIdx + strippedNeedle.length - 1] != null) {
    return {
      start: hayMap[sIdx],
      end: hayMap[sIdx + strippedNeedle.length - 1] + 1,
    };
  }

  // Space-collapsed fallback: matches across glued tokens ("examineall" <-> "examine all")
  const noSpaceChars = [];
  const noSpaceMap = [];
  for (let i = 0; i < lowerHay.length; i++) {
    const ch = lowerHay[i];
    if (/[\p{L}\p{N}]/u.test(ch)) {
      noSpaceChars.push(ch);
      noSpaceMap.push(i);
    }
  }
  const noSpaceHay = noSpaceChars.join('');
  const noSpaceNeedle = lowerNeedle.replace(/[^\p{L}\p{N}]/gu, '');
  if (noSpaceNeedle.length < 4) return null;

  const nsIdx = noSpaceHay.indexOf(noSpaceNeedle);
  if (nsIdx !== -1 && noSpaceMap[nsIdx] != null && noSpaceMap[nsIdx + noSpaceNeedle.length - 1] != null) {
    return {
      start: noSpaceMap[nsIdx],
      end: noSpaceMap[nsIdx + noSpaceNeedle.length - 1] + 1,
    };
  }

  return null;
}

/**
 * Unwraps all existing <mark> highlights inside `container`.
 */
export function clearHighlights(container) {
  if (!container) return;
  const marks = container.querySelectorAll('mark[data-hl-slot]');
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  });
}

function wrapRangeWithMark(range, { slotClass, extraClass, qid, highlightId, title }) {
  const mark = document.createElement('mark');
  mark.className = extraClass ? `${slotClass} ${extraClass}` : slotClass;
  mark.dataset.hlSlot = slotClass;
  if (qid) mark.dataset.qid = qid;
  if (highlightId) mark.dataset.highlightId = highlightId;
  if (title) mark.title = title;

  try {
    range.surroundContents(mark);
    return mark;
  } catch {
    // Range spans partial elements: wrap individual text nodes inside the range
    const root = range.commonAncestorContainer;
    const walker = document.createTreeWalker(
      root.nodeType === Node.TEXT_NODE ? root.parentNode : root,
      NodeFilter.SHOW_TEXT,
      null
    );
    const textNodes = [];
    let n;
    while ((n = walker.nextNode())) {
      if (range.intersectsNode(n) && n.nodeValue.trim().length > 0) {
        textNodes.push(n);
      }
    }
    let firstMark = null;
    for (const tn of textNodes) {
      const subRange = document.createRange();
      const startOff = tn === range.startContainer ? range.startOffset : 0;
      const endOff = tn === range.endContainer ? range.endOffset : tn.nodeValue.length;
      if (endOff <= startOff) continue;
      subRange.setStart(tn, startOff);
      subRange.setEnd(tn, endOff);
      const subMark = document.createElement('mark');
      subMark.className = extraClass ? `${slotClass} ${extraClass}` : slotClass;
      subMark.dataset.hlSlot = slotClass;
      if (qid) subMark.dataset.qid = qid;
      if (highlightId) subMark.dataset.highlightId = highlightId;
      if (title) subMark.title = title;
      try {
        subRange.surroundContents(subMark);
        if (!firstMark) firstMark = subMark;
      } catch {
        // Ignore un-wrappable edge nodes
      }
    }
    return firstMark;
  }
}

/**
 * Applies all 3-slot question highlights + standalone highlights onto `container`.
 * @param {HTMLElement} container
 * @param {Object} opts
 * @param {Array} opts.questions - questions on the current source & page
 * @param {Array} opts.standalone - standalone_highlights on the current source & page
 * @param {string|null} opts.activeQuestionId
 * @returns {{ matched: number, total: number }}
 */
export function applyHighlights(container, { questions = [], standalone = [], activeQuestionId = null } = {}) {
  if (!container) return { matched: 0, total: 0 };
  clearHighlights(container);

  const items = [];
  questions.forEach((q, idx) => {
    const label = `Q${String((q._displayIndex ?? idx) + 1).padStart(2, '0')}`;
    const tierNum = [1, 2, 3].includes(Number(q.tier)) ? Number(q.tier) : 1;
    if (q.source_snippet) {
      items.push({ snippet: q.source_snippet, slotClass: 'hl-source', qid: q.id, title: `${label} · Source` });
    }
    if (q.question_snippet) {
      items.push({ snippet: q.question_snippet, slotClass: 'hl-question', extraClass: `hl-tier-${tierNum}`, qid: q.id, title: `${label} · Question (Tier ${tierNum})` });
    }
    if (q.answer_snippet) {
      items.push({ snippet: q.answer_snippet, slotClass: 'hl-answer', qid: q.id, title: `${label} · Answer` });
    }
  });

  standalone.forEach((hl) => {
    if (hl.snippet) {
      items.push({
        snippet: hl.snippet,
        slotClass: 'hl-standalone',
        highlightId: hl.id,
        title: hl.note ? `Highlight: ${hl.note}` : 'Standalone highlight (click to inspect)',
      });
    }
  });

  let matched = 0;
  for (const item of items) {
    // Rebuild index each time since wrapping splits text nodes
    const { text, map } = buildNormalizedIndex(container);
    const span = findSnippetSpan(text, item.snippet);
    if (!span || !map[span.start] || !map[span.end - 1]) continue;

    const startPos = map[span.start];
    const endPos = map[span.end - 1];
    try {
      const range = document.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, Math.min(endPos.offset + 1, endPos.node.nodeValue.length));
      wrapRangeWithMark(range, item);
      matched += 1;
    } catch {
      // Skip invalid range
    }
  }

  syncActiveHighlight(container, activeQuestionId);
  return { matched, total: items.length };
}

export function syncActiveHighlight(container, activeQuestionId) {
  if (!container) return;
  let hasActive = false;
  container.querySelectorAll('mark[data-hl-slot]').forEach((m) => {
    const isActive = Boolean(activeQuestionId && m.dataset.qid === activeQuestionId);
    m.classList.toggle('hl-active', isActive);
    if (isActive) hasActive = true;
  });
  container.classList.toggle('has-active-hl', hasActive);
}
