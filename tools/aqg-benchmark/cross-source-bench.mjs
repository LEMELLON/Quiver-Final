/* global fetch, console, process */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { fixExtractedText, groupPdfTextItems } from '../../apps/web/js/text-fixer.js';
import { computeDataClassification } from '../../apps/web/js/maker-utils.js';
import { buildDocumentTopicOutline, extractNlCandidates } from '../../apps/web/js/maker-engine/nl-aqg.js';
import { QWEN_AQG_FILTER_PROMPT } from '../../apps/web/js/maker-engine/prompt-builders.js';
import { parseQwenFilterResponse } from '../../apps/web/js/maker-engine/scan-pipeline.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT_MD = path.join(import.meta.dirname, 'reports', 'cross-source-qwen-vs-aqg.md');
const OUT_JSON = path.join(import.meta.dirname, 'reports', 'cross-source-qwen-vs-aqg.json');

const OLLAMA_URL = 'http://127.0.0.1:11434/api/chat';
const OLLAMA_MODEL = 'qwen3:4b';

async function loadPdfJs() {
  const p = path.join(ROOT, 'packages/doc-ingest/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  return await import(pathToFileURL(p).href);
}

async function extractPdf(filePath) {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(filePath)), verbosity: 0 }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    pages.push({ page_no: p, extracted_text: groupPdfTextItems(content.items || []) });
  }
  return pages;
}

async function extractPptx(filePath) {
  const JSZip = require(path.join(ROOT, 'node_modules/.pnpm/jszip@3.10.2/node_modules/jszip'));
  const zip = await JSZip.loadAsync(await fs.readFile(filePath));
  const slideEntries = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
    .sort((a, b) => parseInt(a.match(/slide(\d+)/)[1], 10) - parseInt(b.match(/slide(\d+)/)[1], 10));

  const pages = [];
  for (let i = 0; i < slideEntries.length; i++) {
    const xml = await zip.files[slideEntries[i]].async('string');
    const paras = [...xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g)];
    const lines = paras.map((m) => {
      const lvlMatch = m[1].match(/<a:pPr[^>]*\blvl="(\d+)"/);
      const lvl = lvlMatch ? Math.min(4, parseInt(lvlMatch[1], 10) || 0) : 0;
      const texts = [...m[1].matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)].map((t) =>
        t[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      );
      const line = texts.join('').trim();
      if (!line) return '';
      return `${'  '.repeat(lvl)}${lvl > 0 ? '- ' : ''}${line}`;
    }).filter(Boolean);
    pages.push({ page_no: i + 1, extracted_text: fixExtractedText(lines.join('\n')) });
  }
  return pages;
}

async function extractTxt(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return [{ page_no: 1, extracted_text: fixExtractedText(raw) }];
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
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data?.message?.content || '';
}

async function evaluateSource(name, pages, isLastSource) {
  const candidates = extractNlCandidates(pages, { maxCandidates: 18 });
  const topicOutline = buildDocumentTopicOutline(pages);
  const pageMap = new Map(pages.map((p) => [p.page_no, p.extracted_text]));

  const batch = candidates.slice(0, 6);
  const candidateLines = batch.map((c, idx) => `[${idx}] Q: ${c.draft_stem}\n    A: ${c.correct_answer}`).join('\n');
  const userPrompt = `DOCUMENT OUTLINE:\n${topicOutline}\n\nEvaluate these ${batch.length} candidate questions. Keep clear, meaningful ones and provide 3 distinct distractors for each:\n\n${candidateLines}\n\nReturn ONLY valid JSON.`;
  const rawReply = batch.length
    ? await callOllama(QWEN_AQG_FILTER_PROMPT, userPrompt, isLastSource ? 0 : '5m')
    : '{"items":[]}';

  const registry = new Map();
  const kept = batch.length ? (parseQwenFilterResponse(rawReply, batch, 1, registry) || []) : [];

  let verifiedCount = 0;
  let separatedSnippetCount = 0;
  let stemLeakCount = 0;
  let boilerplateLeakCount = 0;

  for (const q of kept) {
    const pTxt = pageMap.get(q.source_page) || '';
    const cls = computeDataClassification(q, pTxt);
    if (cls === 'verified') verifiedCount++;
    if (q.question_snippet && q.source_snippet && q.question_snippet !== q.source_snippet) {
      separatedSnippetCount++;
    }
    const ans = q.choices?.[q.correct_answer_index] || '';
    if (ans.length >= 4 && q.question_text.toLowerCase().includes(ans.toLowerCase())) stemLeakCount++;
    if (/Prepared by:|Presented by:|Copyright|Date:/i.test(`${q.question_text} ${ans}`)) boilerplateLeakCount++;
  }

  return {
    name,
    pageCount: pages.length,
    stage1Candidates: candidates.length,
    stage2Sent: batch.length,
    stage2Kept: kept.length,
    verifiedCount,
    separatedSnippetCount,
    stemLeakCount,
    boilerplateLeakCount,
    samples: kept.slice(0, 4).map((q) => ({
      page: q.source_page,
      question: q.question_text,
      answer: q.choices[q.correct_answer_index],
      snippetSeparated: q.question_snippet !== q.source_snippet,
      answerScope: q.answer_scope,
    })),
  };
}

async function main() {
  const sources = [
    {
      name: 'SDLC_Methodologies.pdf',
      pages: await extractPdf('C:\\Users\\Danny B. Cantillon\\Downloads\\SDLC_Methodologies.pdf'),
    },
    {
      name: 'PPTx (1).pptx',
      pages: await extractPptx('C:\\Users\\Danny B. Cantillon\\Downloads\\PPTx (1).pptx'),
    },
    {
      name: 'synthetic-ai-security.txt',
      pages: await extractTxt('C:\\Users\\Danny B. Cantillon\\.gemini\\antigravity-cli\\brain\\298422c2-3337-4ba1-a9c8-30a32fa596a7\\scratch\\synthetic-ai-security.txt'),
    },
  ];

  const results = [];
  for (let i = 0; i < sources.length; i++) {
    results.push(await evaluateSource(sources[i].name, sources[i].pages, i === sources.length - 1));
  }

  await fs.mkdir(path.dirname(OUT_JSON), { recursive: true });
  await fs.writeFile(OUT_JSON, JSON.stringify({ evaluatedAt: new Date().toISOString(), results }, null, 2), 'utf8');

  const md = [
    '# Cross-Source AQG + Live `qwen3:4b` Scorecard',
    '',
    '| Source | Pages | Stage-1 Cands | Stage-2 Kept | Verified | Q!=Src Separated | Stem Leaks | Boilerplate Leaks |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...results.map((r) => `| ${r.name} | ${r.pageCount} | ${r.stage1Candidates} | ${r.stage2Kept}/${r.stage2Sent} | ${r.verifiedCount}/${r.stage2Kept} | ${r.separatedSnippetCount}/${r.stage2Kept} | ${r.stemLeakCount} | ${r.boilerplateLeakCount} |`),
    '',
    '## Sample Generated MCQs',
    ...results.flatMap((r) => [
      `### ${r.name}`,
      ...r.samples.map((s) => `- **p.${s.page}** (${s.answerScope}, separated=${s.snippetSeparated}): ${s.question} → **${s.answer}**`),
    ]),
  ].join('\n');
  await fs.writeFile(OUT_MD, md, 'utf8');
  console.log(md);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
