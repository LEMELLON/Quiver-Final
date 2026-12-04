/* global console */
import fs from 'node:fs';
import path from 'node:path';
import { extractNlCandidates } from '../../apps/web/js/maker-engine/nl-aqg.js';

const BASE_DIR = import.meta.dirname;
const CORPUS_PATH = path.join(BASE_DIR, 'extracted', 'corpus-20.json');
const QWEN_PATH = path.join(BASE_DIR, 'reports', 'corpus-20-qwen-aqg.json');
const OUT_MD = path.join(BASE_DIR, 'reports', 'rep4-3agent-vs-qwen-aqg.md');
const OUT_JSON = path.join(BASE_DIR, 'reports', 'rep4-3agent-vs-qwen-aqg.json');

const REPS = [
  { filename: 'RIZ-1-Week-3.pptx', goldFile: 'rep-RIZ-1-Week-3.gold.json' },
  { filename: 'Entity-Framework-Core-Database-First-Approach.pptx', goldFile: 'rep-EF-Core.gold.json' },
  { filename: 'AI-Engineering-Fundamentals-AI-Assisted-Final-Exam.pptx', goldFile: 'rep-AI-Eng.gold.json' },
  { filename: 'AppDevHanzRoca.pdf', goldFile: 'rep-AppDevHanzRoca.gold.json' },
];

function normTokens(str) {
  return String(str || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
}

function tokenJaccard(a, b) {
  const sa = new Set(normTokens(a));
  const sb = new Set(normTokens(b));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function main() {
  const { corpus } = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
  const qwenReport = JSON.parse(fs.readFileSync(QWEN_PATH, 'utf8'));

  const repSummaries = [];
  const mdParts = ['# 4-Domain Representative Comparison: 3-Agent Gold Oracle vs. `Qwen + AQG`', ''];

  for (const rep of REPS) {
    const doc = corpus.find((c) => c.filename === rep.filename);
    const gold = JSON.parse(fs.readFileSync(path.join(BASE_DIR, 'gold', rep.goldFile), 'utf8'));
    const qwenEntry = qwenReport.results.find((r) => r.filename === rep.filename);

    // 1. Unthrottled nl-aqg.js Recall/Precision vs Gold
    const s1All = extractNlCandidates(doc.pages, { maxCandidates: Infinity });
    const keptGold = gold.items.filter((g) => g.keep);
    const t1Gold = keptGold.filter((g) => g.importanceTier === 'T1_CORE');

    let s1MatchedKept = 0;
    let s1MatchedT1 = 0;
    for (const g of keptGold) {
      const hit = s1All.some((c) => Number(c.source_page) === Number(g.page) && (
        tokenJaccard(g.sourceSentence, c.source_snippet) >= 0.35 ||
        tokenJaccard(g.sourceSentence, c.question_snippet) >= 0.35
      ));
      if (hit) {
        s1MatchedKept++;
        if (g.importanceTier === 'T1_CORE') s1MatchedT1++;
      }
    }

    // 2. Question-by-question comparison of Qwen+AQG kept items vs 3-Agent Gold
    const rows = (qwenEntry?.questions || []).map((q, idx) => {
      const samePage = gold.items.filter((g) => Number(g.page) === Number(q.page));
      let best = null;
      let bestSim = 0;
      for (const g of samePage) {
        const sim = Math.max(
          tokenJaccard(g.sourceSentence, q.sourceSnippet),
          tokenJaccard(g.sourceSentence, q.questionSnippet),
          tokenJaccard(`${g.question} ${g.answer}`, `${q.question} ${q.answer}`)
        );
        if (sim > bestSim) {
          bestSim = sim;
          best = g;
        }
      }
      const matched = bestSim >= 0.25 ? best : null;
      return {
        idx: idx + 1,
        page: q.page,
        qwenQuestion: q.question,
        qwenAnswer: q.answer,
        qwenVerified: q.verified,
        goldTier: matched ? matched.importanceTier : 'UNMATCHED',
        goldKeep: matched ? matched.keep : null,
        goldQuestion: matched ? matched.question : '—',
        goldAnswer: matched ? matched.answer : '—',
        sim: Number(bestSim.toFixed(2)),
      };
    });

    const summary = {
      filename: rep.filename,
      goldTotal: gold.items.length,
      goldKept: keptGold.length,
      goldT1: t1Gold.length,
      goldReject: gold.items.length - keptGold.length,
      s1Emitted: s1All.length,
      s1KeptRecall: keptGold.length ? Number((s1MatchedKept / keptGold.length).toFixed(4)) : 1,
      s1T1Recall: t1Gold.length ? Number((s1MatchedT1 / t1Gold.length).toFixed(4)) : 1,
      qwenKept: rows.length,
      qwenMatchedGoldKept: rows.filter((r) => r.goldKeep === true).length,
      qwenMatchedGoldReject: rows.filter((r) => r.goldKeep === false).length,
    };
    repSummaries.push({ summary, rows });

    mdParts.push(`## ${rep.filename}`);
    mdParts.push(`- **3-Agent Gold:** ${summary.goldTotal} total (${summary.goldKept} kept: ${summary.goldT1} T1_CORE, ${summary.goldReject} REJECT)`);
    mdParts.push(`- **Stage-1 \`nl-aqg.js\` Unthrottled:** ${summary.s1Emitted} emitted · Kept Recall: **${(summary.s1KeptRecall * 100).toFixed(1)}%** · T1 Recall: **${(summary.s1T1Recall * 100).toFixed(1)}%**`);
    mdParts.push(`- **Stage-2 \`Qwen + AQG\`:** ${summary.qwenKept} kept · Matched Gold Kept: **${summary.qwenMatchedGoldKept}/${summary.qwenKept}** · Matched Reject: **${summary.qwenMatchedGoldReject}**`);
    mdParts.push('');
    mdParts.push('| # | Page | Gold Tier | `Qwen + AQG` Question | `Qwen + AQG` Answer | 3-Agent Gold Question | 3-Agent Gold Answer |');
    mdParts.push('|---|---:|---|---|---|---|---|');
    for (const r of rows) {
      mdParts.push(`| ${r.idx} | p.${r.page} | ${r.goldTier} | ${String(r.qwenQuestion).replace(/\|/g, '/')} | ${String(r.qwenAnswer).replace(/\|/g, '/')} | ${String(r.goldQuestion).replace(/\|/g, '/')} | ${String(r.goldAnswer).replace(/\|/g, '/')} |`);
    }
    mdParts.push('');
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify({ evaluatedAt: new Date().toISOString(), repSummaries }, null, 2), 'utf8');
  fs.writeFileSync(OUT_MD, mdParts.join('\n'), 'utf8');
  console.log(mdParts.join('\n'));
}

main();
