import { fixExtractedText, groupPdfTextItems } from './text-fixer.js';
import { createOcrSession } from './ocr-engine.js';
import { mirrorToN8n } from './maker-engine/n8n-mirror.js';

const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFJS_WORKER_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
const JSZIP_CDN = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';

const scriptCache = new Map();

function loadScriptOnce(src) {
  if (scriptCache.has(src)) return scriptCache.get(src);
  const p = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load script: ${src}`));
    document.head.appendChild(s);
  });
  scriptCache.set(src, p);
  return p;
}

async function getPdfJs() {
  await loadScriptOnce(PDFJS_CDN);
  const lib = window.pdfjsLib;
  if (!lib) throw new Error('PDF.js failed to initialize');
  lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
  return lib;
}

async function getJSZip() {
  await loadScriptOnce(JSZIP_CDN);
  if (!window.JSZip) throw new Error('JSZip failed to initialize');
  return window.JSZip;
}

function paginateText(text, maxChars = 3000) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [{ pageNo: 1, text: '' }];
  const pages = [];
  let cursor = 0;
  let pageNo = 1;
  while (cursor < clean.length) {
    let end = Math.min(cursor + maxChars, clean.length);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      if (nl > cursor + maxChars * 0.6) end = nl + 1;
    }
    pages.push({ pageNo: pageNo++, text: clean.slice(cursor, end).trim() });
    cursor = end;
  }
  return pages;
}

function chunkPageText(pageNo, text, chunkSize = 900, overlap = 150) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const chunks = [];
  let start = 0;
  let idx = 0;
  while (start < clean.length) {
    let end = Math.min(start + chunkSize, clean.length);
    if (end < clean.length) {
      const space = clean.lastIndexOf(' ', end);
      if (space > start + chunkSize * 0.6) end = space;
    }
    const content = clean.slice(start, end).trim();
    if (content) {
      chunks.push({
        page_no: pageNo,
        chunk_index: idx++,
        content,
        char_start: start,
        char_end: end,
      });
    }
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

/** Text-layer PDF -> per-page Markdown via vendored pdf2md; null on any failure (caller falls back to groupPdfTextItems). */
async function convertPdfToMarkdownPages(pdf, pdfjs) {
  try {
    const { pdfDocumentToMarkdownPages } = await import('./vendor/pdf2md.mjs');
    const out = await pdfDocumentToMarkdownPages(pdf, pdfjs);
    return Array.isArray(out) && out.length === pdf.numPages ? out : null;
  } catch {
    return null;
  }
}

async function extractPdfPages(file, onProgress) {
  const pdfjs = await getPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf), fontExtraProperties: true }).promise;
  const pages = [];
  const mdPages = await convertPdfToMarkdownPages(pdf, pdfjs);
  let currentPercent = 10;
  const ocr = createOcrSession({
    onProgress: (evt) => {
      if (evt?.detail) {
        onProgress?.({ stage: 'extract', percent: currentPercent, detail: evt.detail });
      }
    },
  });
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      currentPercent = Math.round(10 + (i / pdf.numPages) * 35);
      onProgress?.({
        stage: 'extract',
        percent: currentPercent,
        detail: `Extracting PDF page ${i} of ${pdf.numPages}...`,
      });
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      let text = groupPdfTextItems(content.items);

      const isHybridDiagramPage =
        /^(?:Figure|Fig\.|Table)\s+\d+/im.test(text) && text.trim().length < 450;

      if (text.trim().length < 40 || isHybridDiagramPage) {
        onProgress?.({
          stage: 'extract',
          percent: currentPercent,
          detail: `${isHybridDiagramPage && text.trim().length >= 40 ? 'OCR on diagram/table' : 'OCR on image'} page ${i} of ${pdf.numPages}...`,
        });
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(1.75, 1600 / Math.max(1, baseVp.width));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(vp.width));
        canvas.height = Math.max(1, Math.floor(vp.height));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const ocrText = await ocr.recognizeCanvas(canvas);
          if (ocrText) {
            const existingLower = text.toLowerCase();
            const novelLines = ocrText
              .split('\n')
              .map((l) => l.trim())
              .filter((l) => l.length >= 3 && !existingLower.includes(l.toLowerCase()));
            if (novelLines.length) {
              text = text.trim()
                ? `${text.trim()}\n\n[Diagram / Table Text]\n${novelLines.join('\n')}`
                : novelLines.join('\n');
            }
          }
        }
        canvas.width = 0;
        canvas.height = 0;
      } else {
        const md = mdPages?.[i - 1]?.trim();
        if (md) text = fixExtractedText(md);
      }

      pages.push({ pageNo: i, text: fixExtractedText(text) });
    }
  } finally {
    await ocr.finish();
  }
  return { pages, ocrStats: ocr.getStats() };
}

async function computeSha256Hex(uint8) {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
      const digest = await crypto.subtle.digest('SHA-256', uint8);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // ignore WebCrypto fallback
  }
  return null;
}

function collectPptxImagePaths(relsDoc, zip) {
  const imagePaths = [];
  const seen = new Set();
  for (const rel of Array.from(relsDoc.getElementsByTagName('Relationship'))) {
    const target = (rel.getAttribute('Target') || '').replace(/\\/g, '/');
    const match = target.match(/(?:^|\.\.\/|\/)?(ppt\/media\/.+|media\/.+)$/i);
    if (!match) continue;
    const resolved = match[1].toLowerCase().startsWith('ppt/') ? match[1] : `ppt/${match[1]}`;
    if (!/\.(png|jpe?g|webp)$/i.test(resolved)) continue;
    if (zip.files[resolved] && !zip.files[resolved].dir && !seen.has(resolved)) {
      seen.add(resolved);
      imagePaths.push(resolved);
    }
  }
  return imagePaths;
}

async function extractPptxPages(file, onProgress) {
  const JSZip = await getJSZip();
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return na - nb;
    });

  if (!slideEntries.length) {
    throw new Error('No slides found in PPTX archive');
  }

  const parser = new DOMParser();
  const slideImagePaths = new Array(slideEntries.length).fill(null);
  const templateMedia = new Set();

  // Pre-scan slide relationships for template-logo dedup (images appearing on >= 3 slides)
  const targetSlideCount = new Map();
  const hashSlideCount = new Map();
  const targetHash = new Map();
  for (let i = 0; i < slideEntries.length; i++) {
    const slideNum = slideEntries[i].match(/slide(\d+)\.xml$/i)?.[1];
    const relsEntry = slideNum ? zip.files[`ppt/slides/_rels/slide${slideNum}.xml.rels`] : null;
    if (!relsEntry) continue;
    const relsXml = await relsEntry.async('string');
    const relsDoc = parser.parseFromString(relsXml, 'application/xml');
    const paths = collectPptxImagePaths(relsDoc, zip);
    slideImagePaths[i] = paths;
    if (slideEntries.length >= 4) {
      const seenHashes = new Set();
      for (const p of paths) {
        targetSlideCount.set(p, (targetSlideCount.get(p) || 0) + 1);
        let h = targetHash.get(p);
        if (h === undefined) {
          const bytes = await zip.files[p].async('uint8array');
          h = await computeSha256Hex(bytes);
          targetHash.set(p, h);
        }
        if (h && !seenHashes.has(h)) {
          seenHashes.add(h);
          hashSlideCount.set(h, (hashSlideCount.get(h) || 0) + 1);
        }
      }
    }
  }
  if (slideEntries.length >= 4) {
    for (const [p, count] of targetSlideCount.entries()) {
      const h = targetHash.get(p);
      if (count >= 3 || (h && (hashSlideCount.get(h) || 0) >= 3)) {
        templateMedia.add(p);
      }
    }
  }

  const pages = [];
  let currentPercent = 10;
  const ocr = createOcrSession({
    onProgress: (evt) => {
      if (evt?.detail) {
        onProgress?.({ stage: 'extract', percent: currentPercent, detail: evt.detail });
      }
    },
  });
  try {
    for (let i = 0; i < slideEntries.length; i++) {
      currentPercent = Math.round(10 + ((i + 1) / slideEntries.length) * 35);
      onProgress?.({
        stage: 'extract',
        percent: currentPercent,
        detail: `Extracting slide ${i + 1} of ${slideEntries.length}...`,
      });
      const xml = await zip.files[slideEntries[i]].async('string');
      const doc = parser.parseFromString(xml, 'application/xml');
      const pNodes = Array.from(doc.getElementsByTagName('a:p'));
      let rawSlideText = '';
      if (pNodes.length > 0) {
        rawSlideText = pNodes.map((pNode) => {
          const pPr = pNode.getElementsByTagName('a:pPr')[0];
          const lvl = Math.min(4, Math.max(0, parseInt(pPr?.getAttribute('lvl') || '0', 10) || 0));
          // Walk in document order so <a:br/> becomes a line break instead of gluing runs
          const line = Array.from(pNode.getElementsByTagName('*'))
            .map((n) => (n.tagName === 'a:br' ? '\n' : n.tagName === 'a:t' ? n.textContent || '' : ''))
            .join('')
            .split('\n')
            .map((part) => part.trim())
            .filter(Boolean)
            .join(`\n${'  '.repeat(lvl)}`);
          if (!line) return '';
          return `${'  '.repeat(lvl)}${lvl > 0 ? '- ' : ''}${line}`;
        }).filter(Boolean).join('\n');
      } else {
        const nodes = Array.from(doc.getElementsByTagName('a:t'));
        rawSlideText = nodes.map((n) => n.textContent || '').join(' ');
      }
      let text = fixExtractedText(rawSlideText);

      const imagePaths = (slideImagePaths[i] || []).filter((p) => !templateMedia.has(p));
      const isImgOnly = text.trim().length < 40;
      const isHybrid = !isImgOnly && imagePaths.length > 0 && text.trim().length < 350;

      if ((isImgOnly || isHybrid) && imagePaths.length > 0) {
        onProgress?.({
          stage: 'extract',
          percent: currentPercent,
          detail: `${isHybrid ? 'OCR on slide diagram' : 'OCR on slide'} ${i + 1} of ${slideEntries.length}...`,
        });
        const ocrParts = [];
        for (const imgPath of imagePaths.slice(0, 3)) {
          const blob = await zip.files[imgPath].async('blob');
          const ocrText = await ocr.recognizeBlob(blob);
          if (ocrText) ocrParts.push(ocrText);
        }
        const combinedOcr = ocrParts.join('\n').trim();
        if (combinedOcr) {
          if (isImgOnly) {
            text = [text.trim(), combinedOcr].filter(Boolean).join('\n\n');
          } else {
            const existingLower = text.toLowerCase();
            const novelLines = combinedOcr
              .split('\n')
              .map((l) => l.trim())
              .filter((l) => l.length >= 3 && !existingLower.includes(l.toLowerCase()));
            if (novelLines.length) {
              text = `${text.trim()}\n${novelLines.join('\n')}`.trim();
            }
          }
        }
      }

      pages.push({ pageNo: i + 1, text });
    }
  } finally {
    await ocr.finish();
  }
  return { pages, ocrStats: ocr.getStats() };
}

async function extractDocxPages(file, onProgress) {
  onProgress?.({ stage: 'extract', percent: 25, detail: 'Reading DOCX document.xml...' });
  const JSZip = await getJSZip();
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const docEntry = zip.files['word/document.xml'];
  if (!docEntry) throw new Error('Invalid DOCX: word/document.xml missing');

  const xml = await docEntry.async('string');
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const paragraphs = Array.from(doc.getElementsByTagName('w:p'));
  const lines = paragraphs
    .map((p) =>
      Array.from(p.getElementsByTagName('w:t'))
        .map((t) => t.textContent || '')
        .join('')
        .trim()
    )
    .filter(Boolean);

  let text = fixExtractedText(lines.join('\n\n'));
  let ocrStats = null;
  if (text.trim().length < 80) {
    const mediaEntries = Object.keys(zip.files)
      .filter((name) => /^word\/media\/.+\.(png|jpe?g|webp)$/i.test(name) && !zip.files[name].dir)
      .sort()
      .slice(0, 10);

    if (mediaEntries.length > 0) {
      let currentPercent = 25;
      const ocr = createOcrSession({
        onProgress: (evt) => {
          if (evt?.detail) {
            onProgress?.({ stage: 'extract', percent: currentPercent, detail: evt.detail });
          }
        },
      });
      try {
        const ocrParts = [];
        for (let idx = 0; idx < mediaEntries.length; idx++) {
          currentPercent = Math.round(25 + ((idx + 1) / mediaEntries.length) * 20);
          onProgress?.({
            stage: 'extract',
            percent: currentPercent,
            detail: `OCR on DOCX image ${idx + 1} of ${mediaEntries.length}...`,
          });
          const blob = await zip.files[mediaEntries[idx]].async('blob');
          const ocrText = await ocr.recognizeBlob(blob);
          if (ocrText) ocrParts.push(ocrText);
        }
        if (ocrParts.length > 0) {
          text = [text.trim(), ...ocrParts].filter(Boolean).join('\n\n');
        }
      } finally {
        await ocr.finish();
        ocrStats = ocr.getStats();
      }
    }
  }

  return { pages: paginateText(text), ocrStats };
}

async function extractImageOcrPages(file, onProgress) {
  onProgress?.({ stage: 'extract', percent: 15, detail: 'Running OCR on image...' });
  const ocr = createOcrSession({
    onProgress: (evt) => {
      const p = typeof evt?.progress === 'number' ? evt.progress : 0.2;
      onProgress?.({
        stage: 'extract',
        percent: Math.round(15 + p * 30),
        detail: evt?.detail || `OCR ${Math.round(p * 100)}%...`,
      });
    },
  });
  try {
    const text = await ocr.recognizeBlob(file, { skipVisualGate: true });
    return { pages: paginateText(text), ocrStats: ocr.getStats() };
  } finally {
    await ocr.finish();
  }
}

async function extractPagesByExtension(file, onProgress) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  let result;
  if (ext === 'pdf') result = await extractPdfPages(file, onProgress);
  else if (ext === 'pptx') result = await extractPptxPages(file, onProgress);
  else if (ext === 'docx') result = await extractDocxPages(file, onProgress);
  else if (ext === 'txt' || ext === 'md') {
    onProgress?.({ stage: 'extract', percent: 30, detail: 'Reading text file...' });
    result = { pages: paginateText(await file.text()), ocrStats: null };
  } else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    result = await extractImageOcrPages(file, onProgress);
  } else {
    throw new Error(`Unsupported file type ".${ext}". Supported: pdf, pptx, docx, txt, md, png, jpg, jpeg, webp.`);
  }
  return {
    pages: result.pages.map((p) => ({ ...p, text: fixExtractedText(p.text || '') })),
    ocrStats: result.ocrStats || null,
  };
}

export async function ingestSourceFile({ supabase, userId, subjectId, topicId = null, file, onProgress }) {
  if (!supabase || !userId || !subjectId || !file) {
    throw new Error('supabase, userId, subjectId, and file are required');
  }

  onProgress?.({ stage: 'extract', percent: 5, detail: `Preparing ${file.name}...` });
  const { pages, ocrStats } = await extractPagesByExtension(file, onProgress);
  const nonEmptyPages = pages.filter((p) => p.text.trim().length > 0);
  if (!nonEmptyPages.length) {
    throw new Error('File has no readable text content to ingest.');
  }
  const finalPages = pages;

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  // First path segment MUST be subjectId to satisfy sources_objects_write storage RLS
  const storagePath = `${subjectId}/${crypto.randomUUID()}-${safeName}`;

  onProgress?.({ stage: 'upload', percent: 50, detail: 'Uploading file to secure storage...' });
  const { error: uploadErr } = await supabase.storage
    .from('sources')
    .upload(storagePath, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false,
    });
  if (uploadErr) throw uploadErr;

  onProgress?.({ stage: 'db', percent: 65, detail: 'Saving source metadata & pages...' });
  const { data: sourceRow, error: sourceErr } = await supabase
    .from('sources')
    .insert({
      subject_id: subjectId,
      topic_id: topicId || null,
      uploader_id: userId,
      filename: file.name,
      mime_type: file.type || 'application/octet-stream',
      storage_path: storagePath,
      page_count: finalPages.length,
    })
    .select('id')
    .single();
  if (sourceErr || !sourceRow) throw sourceErr || new Error('Failed to insert source');

  const sourceId = sourceRow.id;
  const pageRows = finalPages.map((p) => ({
    source_id: sourceId,
    page_no: p.pageNo,
    extracted_text: p.text,
  }));
  const { error: pagesErr } = await supabase.from('source_pages').insert(pageRows);
  if (pagesErr) throw pagesErr;

  const chunks = [];
  for (const p of finalPages) {
    chunks.push(...chunkPageText(p.pageNo, p.text, 900, 150));
  }

  onProgress?.({ stage: 'chunk', percent: 75, detail: `Indexing ${chunks.length} RAG chunks...` });
  if (chunks.length > 0) {
    const chunkRows = chunks.map((c, globalIdx) => ({
      source_id: sourceId,
      page_no: c.page_no,
      chunk_index: globalIdx,
      content: c.content,
      char_start: c.char_start,
      char_end: c.char_end,
    }));
    const { error: chunkErr } = await supabase.from('source_chunks').insert(chunkRows);
    if (chunkErr) throw chunkErr;
  }

  onProgress?.({ stage: 'embed', percent: 85, detail: 'Generating vector embeddings...' });
  let remaining = chunks.length > 0;
  let batches = 0;
  while (remaining && batches < 40) {
    batches++;
    const { data: embRes, error: embErr } = await supabase.functions.invoke('embed-and-sync-dw', {
      body: { action: 'embed', sourceId, limit: 25 },
    });
    if (embErr) {
      // Non-fatal: full-text search & page fallback still work even if edge function is cold/unavailable
      console.warn('Embedding batch warning:', embErr);
      break;
    }
    remaining = Boolean(embRes?.remaining);
  }

  mirrorToN8n('rag', {
    event: 'rag_ingest',
    filename: file?.name || '',
    sourceId,
    pageCount: finalPages.length,
    chunkCount: chunks.length,
    ocrStats,
    samplePages: finalPages.slice(0, 5).map((p) => ({
      page_no: p.pageNo,
      chars: p.text.length,
      preview: p.text.slice(0, 220),
    })),
    sampleChunks: chunks.slice(0, 10),
  });

  onProgress?.({ stage: 'done', percent: 100, detail: 'Source ready!' });
  return {
    sourceId,
    pageCount: finalPages.length,
    chunkCount: chunks.length,
    ocrStats,
  };
}
