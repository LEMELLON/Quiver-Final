/* global console, process */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { fixExtractedText, groupPdfTextItems } from '../../apps/web/js/text-fixer.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT_FILE = path.join(import.meta.dirname, 'extracted', 'corpus-20.json');

const FILES = [
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-2.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-3.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-4.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-5.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-6.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-7.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-10.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-11.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-12.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-13.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-14.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-15.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-16.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\RIZ-1-Week-17.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\Entity-Framework-Core-Database-First-Approach.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\AI-Engineering-Fundamentals-AI-Assisted-Final-Exam.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\AppDevMidterms2026.pptx',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\AppDevHanzRoca.pdf',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\edp1.pdf',
  'C:\\Users\\Danny B. Cantillon\\Downloads\\edp.pdf',
];

async function loadPdfJs() {
  const p = path.join(ROOT, 'packages/doc-ingest/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  return await import(pathToFileURL(p).href);
}

function isCodeLikeText(text) {
  return /(?:\bpublic\s+class\b|\bnamespace\s+|\busing\s+System\b|\bSELECT\s+.+\s+FROM\b|\bCREATE\s+TABLE\b|\bfunction\s+\w+\(|=>|\{\s*\n|\bvar\s+\w+\s*=)/i.test(text);
}

function countGluedWords(text) {
  return (String(text || '').match(/\b[a-z]{3,}[A-Z][a-z]{2,}\b|\b[a-z]{17,}\b/g) || []).length;
}

async function extractPdfFile(filePath, pdfjs) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(filePath)), verbosity: 0 }).promise;
  const pages = [];
  const imageOnlyPages = [];
  const hybridDiagramPages = [];
  let gluedWordCount = 0;
  let codeLikeSlides = 0;

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = groupPdfTextItems(content.items || []);
    if (text.trim().length < 40) imageOnlyPages.push(p);
    else if (/^(?:Figure|Fig\.|Table)\s+\d+/im.test(text) && text.trim().length < 450) {
      hybridDiagramPages.push(p);
    }
    gluedWordCount += countGluedWords(text);
    if (isCodeLikeText(text)) codeLikeSlides++;
    pages.push({ page_no: p, extracted_text: text });
  }

  return {
    filename: path.basename(filePath),
    filePath,
    type: 'pdf',
    pageCount: doc.numPages,
    imageOnlyPages,
    hybridDiagramPages,
    gluedWordCount,
    codeLikeSlides,
    pages,
  };
}

async function extractPptxFile(filePath, JSZip) {
  const zip = await JSZip.loadAsync(await fs.readFile(filePath));
  const slideEntries = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n))
    .sort((a, b) => parseInt(a.match(/slide(\d+)/)[1], 10) - parseInt(b.match(/slide(\d+)/)[1], 10));

  const pages = [];
  const imageOnlyPages = [];
  const hybridDiagramPages = [];
  let gluedWordCount = 0;
  let codeLikeSlides = 0;

  for (let i = 0; i < slideEntries.length; i++) {
    const slideNo = i + 1;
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

    const text = fixExtractedText(lines.join('\n'));
    const relsPath = `ppt/slides/_rels/slide${slideEntries[i].match(/slide(\d+)/)[1]}.xml.rels`;
    let hasSlideImage = false;
    if (zip.files[relsPath]) {
      const relsXml = await zip.files[relsPath].async('string');
      hasSlideImage = /media\/.+\.(?:png|jpe?g|webp|gif|svg)/i.test(relsXml);
    }

    if (text.trim().length < 40) imageOnlyPages.push(slideNo);
    else if (hasSlideImage && text.trim().length < 350) hybridDiagramPages.push(slideNo);
    gluedWordCount += countGluedWords(text);
    if (isCodeLikeText(text)) codeLikeSlides++;
    pages.push({ page_no: slideNo, extracted_text: text });
  }

  return {
    filename: path.basename(filePath),
    filePath,
    type: 'pptx',
    pageCount: slideEntries.length,
    imageOnlyPages,
    hybridDiagramPages,
    gluedWordCount,
    codeLikeSlides,
    pages,
  };
}

async function main() {
  const pdfjs = await loadPdfJs();
  const JSZip = require(path.join(ROOT, 'node_modules/.pnpm/jszip@3.10.2/node_modules/jszip'));

  const corpus = [];
  const errors = [];

  for (const fp of FILES) {
    try {
      await fs.access(fp);
      const doc = fp.toLowerCase().endsWith('.pdf')
        ? await extractPdfFile(fp, pdfjs)
        : await extractPptxFile(fp, JSZip);
      corpus.push(doc);
      console.log(`OK: ${doc.filename} (${doc.pageCount}p, imgOnly=${doc.imageOnlyPages.length}, hybrid=${doc.hybridDiagramPages.length}, code=${doc.codeLikeSlides})`);
    } catch (err) {
      errors.push({ filePath: fp, error: err.message });
      console.warn(`ERR: ${fp}: ${err.message}`);
    }
  }

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify({ extractedAt: new Date().toISOString(), count: corpus.length, errors, corpus }, null, 2), 'utf8');
  console.log(`Saved ${corpus.length} files (${errors.length} errors) to ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
