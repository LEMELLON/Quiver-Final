/* global fetch, console, process */
import fs from 'node:fs';
import path from 'node:path';
import { computeDataClassification } from '../../apps/web/js/maker-utils.js';
import { buildDocumentTopicOutline, extractNlCandidates } from '../../apps/web/js/maker-engine/nl-aqg.js';
import { QWEN_AQG_FILTER_PROMPT } from '../../apps/web/js/maker-engine/prompt-builders.js';
import { parseQwenFilterResponse } from '../../apps/web/js/maker-engine/scan-pipeline.js';

const BASE_DIR = import.meta.dirname;
const CORPUS_PATH = path.join(BASE_DIR, 'extracted', 'corpus-20.json');
const OUT_JSON = path.join(BASE_DIR, 'reports', 'corpus-20-qwen-aqg.json');
const OUT_MD = path.join(BASE_DIR, 'reports', 'corpus-20-qwen-aqg.md');

const OLLAMA_URL = 'http://127.0.0.1:11434/api/chat';
const OLLAMA_MODEL = 'qwen3:4b';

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
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data?.message?.content || '';
}

async function main() {
  const { corpus } = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
  const results = [];

  for (let i = 0; i < corpus.length; i++) {
    const doc = corpus[i];
    const candidates = extractNlCandidates(doc.pages, { maxCandidates: 20 });
    const topicOutline = buildDocumentTopicOutline(doc.pages);
    const pageMap = new Map(doc.pages.map((p) => [p.page_no, p.extracted_text]));

    const batch = candidates.slice(0, 6);
    let kept = [];
    if (batch.length > 0) {
      const candidateLines = batch.map((c, idx) => `[${idx}] Q: ${c.draft_stem}\n    A: ${c.correct_answer}`).join('\n');
      const userPrompt = `DOCUMENT OUTLINE:\n${topicOutline}\n\nEvaluate these ${batch.length} candidate questions. Keep clear, meaningful ones and provide 3 distinct distractors for each:\n\n${candidateLines}\n\nReturn ONLY valid JSON.`;
      const keepAlive = i === corpus.length - 1 ? 0 : '5m';
      try {
        const rawReply = await callOllama(QWEN_AQG_FILTER_PROMPT, userPrompt, keepAlive);
        kept = parseQwenFilterResponse(rawReply, batch, 1, new Map()) || [];
      } catch (err) {
        console.warn(`Qwen failed on ${doc.filename}: ${err.message}`);
      }
    }

    let verifiedCount = 0;
    let separatedCount = 0;
    let stemLeakCount = 0;
    let boilerplateCount = 0;
    let codeFragCount = 0;

    for (const q of kept) {
      const pTxt = pageMap.get(q.source_page) || '';
      if (computeDataClassification(q, pTxt) === 'verified') verifiedCount++;
      if (q.question_snippet && q.source_snippet && q.question_snippet !== q.source_snippet) separatedCount++;
      const ans = q.choices?.[q.correct_answer_index] || '';
      if (ans.length >= 4 && q.question_text.toLowerCase().includes(ans.toLowerCase())) stemLeakCount++;
      if (/Prepared by:|Presented by:|Copyright|Date:/i.test(`${q.question_text} ${ans}`)) boilerplateCount++;
      if (/\{|\}|=>|public\s+class|namespace\s+|SELECT\s+.+\s+FROM/i.test(`${q.question_text} ${ans}`)) codeFragCount++;
    }

    results.push({
      filename: doc.filename,
      type: doc.type,
      pageCount: doc.pageCount,
      imageOnlyCount: doc.imageOnlyPages.length,
      hybridDiagramCount: doc.hybridDiagramPages.length,
      gluedWordCount: doc.gluedWordCount,
      codeLikeSlides: doc.codeLikeSlides,
      stage1Candidates: candidates.length,
      stage2Sent: batch.length,
      stage2Kept: kept.length,
      verifiedCount,
      separatedCount,
      stemLeakCount,
      boilerplateCount,
      codeFragCount,
      questions: kept.map((q) => ({
        page: q.source_page,
        targetTerm: q.target_term,
        question: q.question_text,
        answer: q.choices?.[q.correct_answer_index],
        choices: q.choices,
        sourceSnippet: q.source_snippet,
        questionSnippet: q.question_snippet,
        answerSnippet: q.answer_snippet,
        answerScope: q.answer_scope,
        verified: computeDataClassification(q, pageMap.get(q.source_page) || '') === 'verified',
      })),
    });
    console.log(`[${i + 1}/${corpus.length}] ${doc.filename}: S1=${candidates.length}, Kept=${kept.length}/${batch.length}, Verified=${verifiedCount}`);
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify({ evaluatedAt: new Date().toISOString(), results }, null, 2), 'utf8');

  const md = [
    '# 20-File Corpus — Upgraded `nl-aqg.js` + Live `qwen3:4b` Scorecard',
    '',
    '| File | Type | Pages | ImgOnly | HybridImg | Glued | CodeSlides | S1 Cands | S2 Kept | Verified | Q!=Src | StemLeak | CodeFrag |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...results.map((r) => `| ${r.filename} | ${r.type} | ${r.pageCount} | ${r.imageOnlyCount} | ${r.hybridDiagramCount} | ${r.gluedWordCount} | ${r.codeLikeSlides} | ${r.stage1Candidates} | ${r.stage2Kept}/${r.stage2Sent} | ${r.verifiedCount}/${r.stage2Kept} | ${r.separatedCount}/${r.stage2Kept} | ${r.stemLeakCount} | ${r.codeFragCount} |`),
  ].join('\n');
  fs.writeFileSync(OUT_MD, md, 'utf8');
  console.log('Done ->', OUT_MD);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
