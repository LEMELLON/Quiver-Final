/* global console, process */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { groupPdfTextItems } from '../../apps/web/js/text-fixer.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEFAULT_PDF = 'C:\\Users\\Danny B. Cantillon\\Downloads\\1Database Security.pdf';
const OUT_FILE = path.join(import.meta.dirname, 'reports', 'diagram-inventory-1Database_Security.json');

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
  throw new Error('pdfjs-dist not found');
}

async function main() {
  const pdfPath = process.argv[2] || DEFAULT_PDF;
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(pdfPath)), verbosity: 0 }).promise;

  const imgOps = new Set([
    pdfjs.OPS?.paintImageXObject,
    pdfjs.OPS?.paintInlineImageXObject,
    pdfjs.OPS?.paintImageMaskXObject,
  ].filter((v) => v != null));

  const inventory = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = groupPdfTextItems(content.items || []);
    const ops = await page.getOperatorList();
    const imageOpCount = (ops?.fnArray || []).filter((fn) => imgOps.has(fn)).length;
    const hasFigureTableCaption = /^(?:Figure|Fig\.|Table)\s+\d+/im.test(text);

    let kind = 'TEXT_ONLY';
    if (text.trim().length < 40) kind = 'IMAGE_ONLY';
    else if ((imageOpCount > 0 && text.trim().length < 500) || (hasFigureTableCaption && text.trim().length < 450)) {
      kind = 'HYBRID_DIAGRAM_TABLE';
    }

    if (kind !== 'TEXT_ONLY' || imageOpCount > 0) {
      inventory.push({
        page: p,
        kind,
        imageOpCount,
        textChars: text.trim().length,
        hasFigureTableCaption,
        preview: text.split('\n').slice(0, 3).join(' | ').slice(0, 140),
      });
    }
  }

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify({
    sourceFile: path.basename(pdfPath),
    totalPages: doc.numPages,
    imageOnlyPages: inventory.filter((x) => x.kind === 'IMAGE_ONLY').map((x) => x.page),
    hybridDiagramTablePages: inventory.filter((x) => x.kind === 'HYBRID_DIAGRAM_TABLE').map((x) => x.page),
    inventory,
  }, null, 2), 'utf8');

  console.log(JSON.stringify({
    totalPages: doc.numPages,
    imageOnlyPages: inventory.filter((x) => x.kind === 'IMAGE_ONLY').map((x) => x.page),
    hybridDiagramTablePages: inventory.filter((x) => x.kind === 'HYBRID_DIAGRAM_TABLE').map((x) => x.page),
    pagesWithAnyEmbeddedImageOps: inventory.filter((x) => x.imageOpCount > 0).map((x) => x.page),
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
