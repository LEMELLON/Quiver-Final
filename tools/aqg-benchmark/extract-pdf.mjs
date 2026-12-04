/* global console, process */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { groupPdfTextItems } from '../../apps/web/js/text-fixer.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEFAULT_PDF = 'C:\\Users\\Danny B. Cantillon\\Downloads\\1Database Security.pdf';
const OUT_FILE = path.join(import.meta.dirname, 'extracted', '1Database_Security.pages.json');

async function loadPdfJs() {
  const candidates = [
    path.join(ROOT, 'packages/doc-ingest/node_modules/pdfjs-dist/legacy/build/pdf.mjs'),
    path.join(ROOT, 'packages/doc-ingest/node_modules/pdfjs-dist/build/pdf.mjs'),
    path.join(ROOT, 'node_modules/.pnpm/pdfjs-dist@6.5.438/node_modules/pdfjs-dist/legacy/build/pdf.mjs'),
  ];
  for (const p of candidates) {
    try {
      await fs.access(p);
      return await import(pathToFileURL(p).href);
    } catch {
      // try next
    }
  }
  throw new Error('Could not locate pdfjs-dist in workspace.');
}

function buildCleanReferenceText(items = []) {
  const positioned = [];
  for (const it of items) {
    const str = it?.str;
    if (!str || !String(str).length) continue;
    const tr = Array.isArray(it.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
    const fontHeight = Math.max(6, Math.hypot(tr[2] || 0, tr[3] || 0) || Math.abs(tr[0]) || 12);
    const x = Number(tr[4]) || 0;
    const y = Number(tr[5]) || 0;
    const width = Number(it.width) || (String(str).length * fontHeight * 0.45);
    positioned.push({ str: String(str), x, y, width, fontHeight });
  }
  if (!positioned.length) return '';

  positioned.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of positioned) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && Math.abs(lastLine.y - item.y) <= Math.max(4, item.fontHeight * 0.45)) {
      lastLine.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  const lineObjs = lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    const minX = line.items[0].x;
    let text = '';
    let prevEnd = null;
    let prevFh = 12;
    for (const it of line.items) {
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        const threshold = Math.max(1.0, Math.min(prevFh, it.fontHeight) * 0.12);
        if (gap > threshold && !text.endsWith(' ') && !it.str.startsWith(' ')) {
          text += ' ';
        }
      }
      text += it.str;
      prevEnd = it.x + it.width;
      prevFh = it.fontHeight;
    }
    return {
      minX,
      text: text.replace(/\u00a0/g, ' ').replace(/[ \t]{2,}/g, ' ').trim(),
    };
  }).filter((l) => l.text.length > 0);

  if (!lineObjs.length) return '';
  const xs = lineObjs.map((l) => l.minX).sort((a, b) => a - b);
  const baseX = xs[0];

  return lineObjs.map((l) => {
    const delta = Math.max(0, l.minX - baseX);
    const indentLevel = delta < 12 ? 0 : Math.min(4, Math.round(delta / 22));
    return `${'  '.repeat(indentLevel)}${l.text}`;
  }).join('\n');
}

async function main() {
  const pdfPath = process.argv[2] || DEFAULT_PDF;
  const pdfBytes = new Uint8Array(await fs.readFile(pdfPath));
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: pdfBytes, verbosity: 0 }).promise;

  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items = content?.items || [];
    pages.push({
      page_no: p,
      pageNumber: p,
      clean_reference_text: buildCleanReferenceText(items),
      app_extracted_text: groupPdfTextItems(items),
    });
  }

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(
    OUT_FILE,
    JSON.stringify({
      sourceFile: path.basename(pdfPath),
      pageCount: doc.numPages,
      extractedAt: new Date().toISOString(),
      pages,
    }, null, 2),
    'utf8'
  );
  console.log(`Extracted ${doc.numPages} pages to ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
