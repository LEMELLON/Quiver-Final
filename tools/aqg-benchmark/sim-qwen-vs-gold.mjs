/* global fetch, console, process */
import fs from 'node:fs';
import path from 'node:path';
import { buildDocumentTopicOutline, extractNlCandidates } from '../../apps/web/js/maker-engine/nl-aqg.js';
import { QWEN_AQG_FILTER_PROMPT } from '../../apps/web/js/maker-engine/prompt-builders.js';
import { parseQwenFilterResponse } from '../../apps/web/js/maker-engine/scan-pipeline.js';

const BASE_DIR = import.meta.dirname;
const PAGES_PATH = path.join(BASE_DIR, 'extracted', '1Database_Security.pages.json');
const GOLD_PATH = path.join(BASE_DIR, 'gold', '1Database_Security.gold.json');
const OUT_MD = path.join(BASE_DIR, 'reports', 'sim-qwen-vs-gold-1Database_Security.md');
const OUT_JSON = path.join(BASE_DIR, 'reports', 'sim-qwen-vs-gold-1Database_Security.json');

const OLLAMA_URL = 'http://127.0.0.1:11434/api/chat';
const OLLAMA_MODEL = 'qwen3:4b';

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

async function callOllama(systemPrompt, userPrompt, keepAlive = '5m') {
  const res = await fetch(OLLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      stream: false,
      think: false,
      format: 'json',
      keep_alive: keepAlive,
      options: { temperature: 0.2, num_predict: 900 },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) {
    throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
  }
  const data = await res.json();
  return data?.message?.content || '';
}

async function main() {
  const pagesDoc = JSON.parse(fs.readFileSync(PAGES_PATH, 'utf8'));
  const goldDoc = JSON.parse(fs.readFileSync(GOLD_PATH, 'utf8'));
  const appPages = pagesDoc.pages.map((p) => ({
    page_no: p.page_no,
    extracted_text: p.app_extracted_text,
  }));

  const candidates = extractNlCandidates(appPages, { maxCandidates: 24 });
  const topicOutline = buildDocumentTopicOutline(appPages);
  const registry = new Map();
  const generated = [];

  const batchSize = 6;
  const totalBatches = Math.ceil(candidates.length / batchSize);

  for (let b = 0; b < totalBatches; b++) {
    const batch = candidates.slice(b * batchSize, (b + 1) * batchSize);
    const candidateLines = batch
      .map((c, idx) => `[${idx}] Q: ${c.draft_stem}\n    A: ${c.correct_answer}`)
      .join('\n');
    const userPrompt = `DOCUMENT OUTLINE:\n${topicOutline}\n\nEvaluate these ${batch.length} candidate questions. Keep clear, meaningful ones and provide 3 distinct distractors for each:\n\n${candidateLines}\n\nReturn ONLY valid JSON.`;
    const keepAlive = b === totalBatches - 1 ? 0 : '5m';
    const rawReply = await callOllama(QWEN_AQG_FILTER_PROMPT, userPrompt, keepAlive);
    const kept = parseQwenFilterResponse(rawReply, batch, 1, registry) || [];
    generated.push(...kept);
  }

  // Compare generated MCQs against Agent 1+2 Gold Dataset
  const comparisons = generated.map((q, idx) => {
    const samePageGold = goldDoc.items.filter((g) => Number(g.page) === Number(q.source_page));
    let bestGold = null;
    let bestSim = 0;
    for (const g of samePageGold) {
      const sim = Math.max(
        tokenJaccard(g.sourceSentence, q.source_snippet),
        tokenJaccard(g.sourceSentence, q.question_snippet),
        tokenJaccard(`${g.mainSubject} ${g.answer}`, `${q.target_term} ${q.choices[q.correct_answer_index]}`)
      );
      if (sim > bestSim) {
        bestSim = sim;
        bestGold = g;
      }
    }
    const ans = q.choices[q.correct_answer_index] || '';
    const stemLeak = ans.length >= 4 && q.question_text.toLowerCase().includes(ans.toLowerCase());
    const validChoices = Array.isArray(q.choices) && q.choices.length === 4 && new Set(q.choices.map((c) => c.toLowerCase())).size === 4;

    return {
      idx: idx + 1,
      page: q.source_page,
      qwenQuestion: q.question_text,
      qwenAnswer: ans,
      qwenChoices: q.choices,
      answerScope: q.answer_scope,
      definitionType: q.definition_type,
      stemLeak,
      validChoices,
      matchedGoldId: bestSim >= 0.30 ? bestGold?.id : null,
      goldKeep: bestSim >= 0.30 ? Boolean(bestGold?.keep) : null,
      goldTier: bestSim >= 0.30 ? bestGold?.importanceTier : 'UNMATCHED',
      goldQuestion: bestSim >= 0.30 ? bestGold?.question : null,
      goldAnswer: bestSim >= 0.30 ? bestGold?.answer : null,
      sim: Number(bestSim.toFixed(3)),
    };
  });

  const matchedKept = comparisons.filter((c) => c.goldKeep === true).length;
  const headerLeaks = comparisons.filter((c) => c.goldKeep === false).length;
  const stemLeaks = comparisons.filter((c) => c.stemLeak).length;
  const validMcqs = comparisons.filter((c) => c.validChoices).length;

  const summary = {
    stage1CandidatesSent: candidates.length,
    stage2KeptByQwen: generated.length,
    matchedKeptGoldFacts: matchedKept,
    goldFactMatchRate: generated.length ? Number((matchedKept / generated.length).toFixed(4)) : 0,
    headerBoilerplateLeaks: headerLeaks,
    stemLeaks,
    valid4ChoiceMcqs: validMcqs,
  };

  fs.writeFileSync(OUT_JSON, JSON.stringify({ summary, comparisons }, null, 2), 'utf8');

  const md = [
    '# Head-to-Head Simulation: Upgraded `nl-aqg.js` + Live `qwen3:4b` vs. Agent 1+2 Gold Oracle',
    '',
    `- **Stage-1 NL-AQG Candidates Sent:** ${summary.stage1CandidatesSent}`,
    `- **Stage-2 Kept by \`qwen3:4b\`:** ${summary.stage2KeptByQwen}`,
    `- **Matched Kept Gold Facts (\`T1_CORE / T2_DETAIL\`):** ${summary.matchedKeptGoldFacts} / ${summary.stage2KeptByQwen} (${(summary.goldFactMatchRate * 100).toFixed(1)}%)`,
    `- **Header / Boilerplate Leaks (\`REJECT\`):** ${summary.headerBoilerplateLeaks}`,
    `- **Stem Leaks / Answer Contradictions:** ${summary.stemLeaks}`,
    `- **Valid 4-Choice MCQs:** ${summary.valid4ChoiceMcqs} / ${summary.stage2KeptByQwen}`,
    '',
    '## Side-by-Side Sample Comparison (First 12 Generated)',
    '| # | Page | Gold Tier | Qwen+AQG Question | Qwen+AQG Answer | Agent 1+2 Gold Question |',
    '|---|---:|---|---|---|---|',
    ...comparisons.slice(0, 12).map((c) => `| ${c.idx} | p.${c.page} | ${c.goldTier} | ${c.qwenQuestion.replace(/\|/g, '/')} | ${c.qwenAnswer.replace(/\|/g, '/')} | ${(c.goldQuestion || '—').replace(/\|/g, '/')} |`),
  ].join('\n');
  fs.writeFileSync(OUT_MD, md, 'utf8');

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
