/* global console, process */
import fs from 'node:fs/promises';
import path from 'node:path';
import { extractNlCandidates } from '../../apps/web/js/maker-engine/nl-aqg.js';

const BASE_DIR = import.meta.dirname;
const PAGES_PATH = path.join(BASE_DIR, 'extracted', '1Database_Security.pages.json');
const AGENT1_PATH = path.join(BASE_DIR, 'gold', '1Database_Security.agent1.json');
const GOLD_PATH = path.join(BASE_DIR, 'gold', '1Database_Security.gold.json');
const REPORT_JSON = path.join(BASE_DIR, 'reports', 'baseline-1Database_Security.json');
const REPORT_MD = path.join(BASE_DIR, 'reports', 'baseline-1Database_Security.md');

const IMMUTABLE_FIELDS = [
  'id', 'orderIndex', 'page', 'sourceSentence', 'sourceLineType',
  'question', 'mainSubject', 'localSubject', 'answer',
  'requiresInheritance', 'inheritanceType',
];

function normTokens(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function normStr(str) {
  return normTokens(str).join(' ');
}

function tokenJaccard(a, b) {
  const sa = new Set(normTokens(a));
  const sb = new Set(normTokens(b));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function tokenF1(pred, gold) {
  const pa = normTokens(pred);
  const ga = normTokens(gold);
  if (!pa.length || !ga.length) return 0;
  const gCounts = new Map();
  for (const t of ga) gCounts.set(t, (gCounts.get(t) || 0) + 1);
  let match = 0;
  for (const t of pa) {
    const c = gCounts.get(t) || 0;
    if (c > 0) {
      match++;
      gCounts.set(t, c - 1);
    }
  }
  if (!match) return 0;
  const prec = match / pa.length;
  const rec = match / ga.length;
  return (2 * prec * rec) / (prec + rec);
}

function containmentScore(a, b) {
  const na = normStr(a);
  const nb = normStr(b);
  if (!na || !nb) return 0;
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (longer.includes(shorter)) {
    return shorter.length / Math.max(1, longer.length * 0.5) >= 0.7 ? 0.85 : 0.72;
  }
  return 0;
}

function similarity(goldItem, cand) {
  if (Number(cand.source_page) !== Number(goldItem.page)) return 0;
  const s1 = Math.max(
    tokenJaccard(goldItem.sourceSentence, cand.source_snippet),
    tokenJaccard(goldItem.sourceSentence, cand.question_snippet),
    containmentScore(goldItem.sourceSentence, cand.source_snippet),
    containmentScore(goldItem.sourceSentence, cand.question_snippet)
  );
  return s1;
}

function verifyImmutability(agent1, gold) {
  if (agent1.items.length !== gold.items.length) {
    return { ok: false, reason: `Item count mismatch: ${agent1.items.length} vs ${gold.items.length}` };
  }
  const byId = new Map(agent1.items.map((x) => [x.id, x]));
  const diffs = [];
  for (const g of gold.items) {
    const a = byId.get(g.id);
    if (!a) {
      diffs.push(`Missing id ${g.id}`);
      continue;
    }
    for (const f of IMMUTABLE_FIELDS) {
      if (a[f] !== g[f]) {
        diffs.push(`${g.id}.${f}: "${a[f]}" !== "${g[f]}"`);
      }
    }
  }
  return { ok: diffs.length === 0, diffs };
}

function evaluateMode(goldItems, candidates) {
  const pairs = [];
  for (let gi = 0; gi < goldItems.length; gi++) {
    for (let ci = 0; ci < candidates.length; ci++) {
      const sim = similarity(goldItems[gi], candidates[ci]);
      if (sim >= 0.45) pairs.push({ gi, ci, sim });
    }
  }
  pairs.sort((a, b) => b.sim - a.sim);

  const usedG = new Set();
  const usedC = new Set();
  const matches = [];
  for (const p of pairs) {
    if (usedG.has(p.gi) || usedC.has(p.ci)) continue;
    usedG.add(p.gi);
    usedC.add(p.ci);
    matches.push({ gold: goldItems[p.gi], cand: candidates[p.ci], sim: p.sim });
  }

  const tp = matches.filter((m) => m.gold.keep);
  const fpMatchedReject = matches.filter((m) => !m.gold.keep);
  const unmatchedCands = candidates.filter((_, ci) => !usedC.has(ci));
  const fpTotal = fpMatchedReject.length + unmatchedCands.length;
  const fn = goldItems.filter((g, gi) => g.keep && !usedG.has(gi));

  const tierStats = {};
  for (const tier of ['T1_CORE', 'T2_DETAIL', 'T3_MINOR']) {
    const total = goldItems.filter((g) => g.keep && g.importanceTier === tier).length;
    const hit = tp.filter((m) => m.gold.importanceTier === tier).length;
    tierStats[tier] = {
      hit,
      total,
      recall: total ? Number((hit / total).toFixed(4)) : 1,
    };
  }

  const noiseFP = fpMatchedReject.filter((m) =>
    m.gold.rejectReason === 'HEADER_FOOTER_BOILERPLATE' || m.gold.rejectReason === 'NON_FACTUAL_OR_OPINION'
  ).length;

  const spanCounts = { SPAN_EXACT: 0, SPAN_OVERLAP: 0, SPAN_INVERTED_QA: 0, SPAN_WRONG: 0 };
  const spanExamples = { SPAN_INVERTED_QA: [], SPAN_WRONG: [] };
  for (const m of tp) {
    const ansF1 = tokenF1(m.cand.correct_answer, m.gold.answer);
    const subjF1 = tokenF1(m.cand.target_term, m.gold.mainSubject);
    const localF1 = tokenF1(m.cand.target_term, m.gold.localSubject);
    const invAns = tokenF1(m.cand.correct_answer, m.gold.mainSubject);
    const invSubj = tokenF1(m.cand.target_term, m.gold.answer);

    if (ansF1 >= 0.9 && Math.max(subjF1, localF1) >= 0.8) {
      spanCounts.SPAN_EXACT++;
    } else if (invAns >= 0.7 && invSubj >= 0.7) {
      spanCounts.SPAN_INVERTED_QA++;
      if (spanExamples.SPAN_INVERTED_QA.length < 10) {
        spanExamples.SPAN_INVERTED_QA.push({
          page: m.gold.page,
          goldQ: m.gold.question,
          goldA: m.gold.answer,
          candTarget: m.cand.target_term,
          candA: m.cand.correct_answer,
        });
      }
    } else if (ansF1 >= 0.4) {
      spanCounts.SPAN_OVERLAP++;
    } else {
      spanCounts.SPAN_WRONG++;
      if (spanExamples.SPAN_WRONG.length < 10) {
        spanExamples.SPAN_WRONG.push({
          page: m.gold.page,
          goldSrc: m.gold.sourceSentence,
          goldA: m.gold.answer,
          candTarget: m.cand.target_term,
          candA: m.cand.correct_answer,
          candStem: m.cand.draft_stem,
        });
      }
    }
  }

  const inhGold = goldItems.filter((g) => g.keep && g.requiresInheritance);
  const inhTP = tp.filter((m) => m.gold.requiresInheritance);
  const inhCorrect = inhTP.filter((m) => {
    const combined = `${m.cand.target_term} ${m.cand.draft_stem}`;
    return tokenF1(m.cand.target_term, m.gold.mainSubject) >= 0.75 ||
      normStr(combined).includes(normStr(m.gold.mainSubject));
  });

  return {
    totalCandidates: candidates.length,
    tp: tp.length,
    fp: fpTotal,
    fn: fn.length,
    precision: candidates.length ? Number((tp.length / candidates.length).toFixed(4)) : 0,
    noiseFPRate: candidates.length ? Number((noiseFP / candidates.length).toFixed(4)) : 0,
    tierStats,
    spanCounts,
    spanExamples,
    inheritance: {
      totalRequired: inhGold.length,
      matchedTP: inhTP.length,
      resolvedCorrect: inhCorrect.length,
      accuracyOverAllRequired: inhGold.length ? Number((inhCorrect.length / inhGold.length).toFixed(4)) : 1,
      accuracyOverMatched: inhTP.length ? Number((inhCorrect.length / inhTP.length).toFixed(4)) : 0,
    },
    sampleFNs: fn.filter((g) => g.importanceTier === 'T1_CORE').slice(0, 12).map((g) => ({
      id: g.id, page: g.page, type: g.sourceLineType, src: g.sourceSentence, ans: g.answer,
    })),
    sampleFPs: [
      ...fpMatchedReject.map((m) => ({
        page: m.cand.source_page, reason: m.gold.rejectReason, target: m.cand.target_term, ans: m.cand.correct_answer, stem: m.cand.draft_stem,
      })),
      ...unmatchedCands.map((c) => ({
        page: c.source_page, reason: 'UNMATCHED_CANDIDATE', target: c.target_term, ans: c.correct_answer, stem: c.draft_stem,
      })),
    ].slice(0, 12),
  };
}

function measureExtractionIntegrity(pages, goldItems) {
  let gluedTokens = [];
  let brokenKerning = [];
  for (const p of pages) {
    const text = p.app_extracted_text || '';
    const glued = text.match(/\b[a-z]{3,}[A-Z][a-z]{2,}\b|\b[a-z]{16,}\b/g) || [];
    for (const tok of glued) gluedTokens.push({ page: p.page_no, token: tok });
    const kern = text.match(/(?:\b[A-Za-z]\s+){2,}[A-Za-z]\b/g) || [];
    for (const k of kern) brokenKerning.push({ page: p.page_no, run: k });
  }

  const bulletGold = goldItems.filter((g) => g.keep && (g.sourceLineType === 'heading_bullet' || g.sourceLineType === 'nested_bullet'));
  let flattenedCount = 0;
  for (const g of bulletGold) {
    const p = pages.find((x) => x.page_no === g.page);
    if (!p) continue;
    const hasIndentOrBullet = p.app_extracted_text.split('\n').some((line) =>
      (/^\s{2,}|^[-•●▪]\s+/.test(line)) && normStr(line).includes(normStr(g.sourceSentence).slice(0, 20))
    );
    if (!hasIndentOrBullet) flattenedCount++;
  }

  return {
    gluedWordCount: gluedTokens.length,
    gluedWordSamples: gluedTokens.slice(0, 15),
    brokenKerningCount: brokenKerning.length,
    brokenKerningSamples: brokenKerning.slice(0, 10),
    bulletGoldTotal: bulletGold.length,
    bulletFlattenedCount: flattenedCount,
    bulletFlattenRate: bulletGold.length ? Number((flattenedCount / bulletGold.length).toFixed(4)) : 0,
  };
}

async function main() {
  const pagesDoc = JSON.parse(await fs.readFile(PAGES_PATH, 'utf8'));
  const agent1 = JSON.parse(await fs.readFile(AGENT1_PATH, 'utf8'));
  const gold = JSON.parse(await fs.readFile(GOLD_PATH, 'utf8'));

  const imm = verifyImmutability(agent1, gold);
  if (!imm.ok) {
    console.error('IMMUTABILITY CHECK FAILED:', imm.diffs?.slice(0, 10) || imm.reason);
    process.exit(2);
  }
  console.log('Immutability check PASSED: 0 diffs across', gold.items.length, 'items.');

  const appPages = pagesDoc.pages.map((p) => ({
    page_no: p.page_no,
    extracted_text: p.app_extracted_text,
  }));

  const unthrottledCands = extractNlCandidates(appPages, { maxCandidates: Infinity });
  const cappedCands = extractNlCandidates(appPages, { maxCandidates: 20 });

  const unthrottled = evaluateMode(gold.items, unthrottledCands);
  const capped20 = evaluateMode(gold.items, cappedCands);
  const extraction = measureExtractionIntegrity(pagesDoc.pages, gold.items);

  const capStarvationT1 = Number((unthrottled.tierStats.T1_CORE.recall - capped20.tierStats.T1_CORE.recall).toFixed(4));

  const report = {
    evaluatedAt: new Date().toISOString(),
    sourceFile: pagesDoc.sourceFile,
    goldSummary: {
      total: gold.items.length,
      T1_CORE: gold.items.filter((x) => x.importanceTier === 'T1_CORE').length,
      T2_DETAIL: gold.items.filter((x) => x.importanceTier === 'T2_DETAIL').length,
      T3_MINOR: gold.items.filter((x) => x.importanceTier === 'T3_MINOR').length,
      REJECT: gold.items.filter((x) => x.importanceTier === 'REJECT').length,
    },
    capStarvationT1,
    unthrottled,
    capped20,
    extraction,
  };

  await fs.mkdir(path.dirname(REPORT_JSON), { recursive: true });
  await fs.writeFile(REPORT_JSON, JSON.stringify(report, null, 2), 'utf8');

  const md = `# Baseline AQG Scorecard — ${pagesDoc.sourceFile}

- **Gold Dataset:** ${report.goldSummary.total} items (T1_CORE: ${report.goldSummary.T1_CORE}, T2_DETAIL: ${report.goldSummary.T2_DETAIL}, T3_MINOR: ${report.goldSummary.T3_MINOR}, REJECT: ${report.goldSummary.REJECT})
- **Immutability Check:** PASSED (0 Agent-1 fields modified by Agent 2)

## 1. Metric Scorecard (Unthrottled vs. Cap@20)

| Metric | Unthrottled (Infinity) | Production Cap (20) |
|---|---|---|
| Total Candidates Emitted | ${unthrottled.totalCandidates} | ${capped20.totalCandidates} |
| Precision | ${(unthrottled.precision * 100).toFixed(1)}% (${unthrottled.tp}/${unthrottled.totalCandidates}) | ${(capped20.precision * 100).toFixed(1)}% (${capped20.tp}/${capped20.totalCandidates}) |
| Noise FP Rate | ${(unthrottled.noiseFPRate * 100).toFixed(1)}% | ${(capped20.noiseFPRate * 100).toFixed(1)}% |
| Recall — T1_CORE | ${(unthrottled.tierStats.T1_CORE.recall * 100).toFixed(1)}% (${unthrottled.tierStats.T1_CORE.hit}/${unthrottled.tierStats.T1_CORE.total}) | ${(capped20.tierStats.T1_CORE.recall * 100).toFixed(1)}% (${capped20.tierStats.T1_CORE.hit}/${capped20.tierStats.T1_CORE.total}) |
| Recall — T2_DETAIL | ${(unthrottled.tierStats.T2_DETAIL.recall * 100).toFixed(1)}% (${unthrottled.tierStats.T2_DETAIL.hit}/${unthrottled.tierStats.T2_DETAIL.total}) | ${(capped20.tierStats.T2_DETAIL.recall * 100).toFixed(1)}% (${capped20.tierStats.T2_DETAIL.hit}/${capped20.tierStats.T2_DETAIL.total}) |
| Recall — T3_MINOR | ${(unthrottled.tierStats.T3_MINOR.recall * 100).toFixed(1)}% (${unthrottled.tierStats.T3_MINOR.hit}/${unthrottled.tierStats.T3_MINOR.total}) | ${(capped20.tierStats.T3_MINOR.recall * 100).toFixed(1)}% (${capped20.tierStats.T3_MINOR.hit}/${capped20.tierStats.T3_MINOR.total}) |
| CapStarvation_T1 | — | ${(capStarvationT1 * 100).toFixed(1)}% |
| Span Accuracy (EXACT / OVERLAP / INVERTED / WRONG) | ${unthrottled.spanCounts.SPAN_EXACT} / ${unthrottled.spanCounts.SPAN_OVERLAP} / ${unthrottled.spanCounts.SPAN_INVERTED_QA} / ${unthrottled.spanCounts.SPAN_WRONG} | ${capped20.spanCounts.SPAN_EXACT} / ${capped20.spanCounts.SPAN_OVERLAP} / ${capped20.spanCounts.SPAN_INVERTED_QA} / ${capped20.spanCounts.SPAN_WRONG} |
| Nested Inheritance Accuracy (over all required) | ${(unthrottled.inheritance.accuracyOverAllRequired * 100).toFixed(1)}% (${unthrottled.inheritance.resolvedCorrect}/${unthrottled.inheritance.totalRequired}) | ${(capped20.inheritance.accuracyOverAllRequired * 100).toFixed(1)}% (${capped20.inheritance.resolvedCorrect}/${capped20.inheritance.totalRequired}) |

## 2. Extraction Integrity
- **Glued Words (EXT_GLUED_WORD):** ${extraction.gluedWordCount}
- **Broken Kerning (EXT_BROKEN_KERNING):** ${extraction.brokenKerningCount}
- **Bullet Structure Flattened (EXT_FLATTENED_STRUCTURE):** ${extraction.bulletFlattenedCount}/${extraction.bulletGoldTotal} (${(extraction.bulletFlattenRate * 100).toFixed(1)}%)
`;

  await fs.writeFile(REPORT_MD, md, 'utf8');
  console.log(md);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
