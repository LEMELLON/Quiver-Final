const PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFJS_WORKER_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
const JSZIP_CDN = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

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

async function getTesseract() {
  await loadScriptOnce(TESSERACT_CDN);
  if (!window.Tesseract) throw new Error('Tesseract.js failed to initialize');
  return window.Tesseract;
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

async function extractPdfPages(file, onProgress) {
  const pdfjs = await getPdfJs();
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    onProgress?.({
      stage: 'extract',
      percent: Math.round(10 + (i / pdf.numPages) * 35),
      detail: `Extracting PDF page ${i} of ${pdf.numPages}...`,
    });
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items.map((it) => it.str || '').join(' ').replace(/\s+/g, ' ').trim();
    pages.push({ pageNo: i, text });
  }
  return pages;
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
  const pages = [];
  for (let i = 0; i < slideEntries.length; i++) {
    onProgress?.({
      stage: 'extract',
      percent: Math.round(10 + ((i + 1) / slideEntries.length) * 35),
      detail: `Extracting slide ${i + 1} of ${slideEntries.length}...`,
    });
    const xml = await zip.files[slideEntries[i]].async('string');
    const doc = parser.parseFromString(xml, 'application/xml');
    const nodes = Array.from(doc.getElementsByTagName('a:t'));
    const text = nodes.map((n) => n.textContent || '').join(' ').replace(/\s+/g, ' ').trim();
    pages.push({ pageNo: i + 1, text });
  }
  return pages;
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

  return paginateText(lines.join('\n\n'));
}

async function extractImageOcrPages(file, onProgress) {
  const Tesseract = await getTesseract();
  onProgress?.({ stage: 'extract', percent: 15, detail: 'Running OCR on image...' });
  const result = await Tesseract.recognize(file, 'eng', {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.({
          stage: 'extract',
          percent: Math.round(15 + m.progress * 30),
          detail: `OCR ${Math.round(m.progress * 100)}%...`,
        });
      }
    },
  });
  return paginateText(result?.data?.text || '');
}

async function extractPagesByExtension(file, onProgress) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return extractPdfPages(file, onProgress);
  if (ext === 'pptx') return extractPptxPages(file, onProgress);
  if (ext === 'docx') return extractDocxPages(file, onProgress);
  if (ext === 'txt' || ext === 'md') {
    onProgress?.({ stage: 'extract', percent: 30, detail: 'Reading text file...' });
    return paginateText(await file.text());
  }
  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    return extractImageOcrPages(file, onProgress);
  }
  throw new Error(`Unsupported file type ".${ext}". Supported: pdf, pptx, docx, txt, md, png, jpg, jpeg, webp.`);
}

export async function ingestSourceFile({ supabase, userId, subjectId, topicId = null, file, onProgress }) {
  if (!supabase || !userId || !subjectId || !file) {
    throw new Error('supabase, userId, subjectId, and file are required');
  }

  onProgress?.({ stage: 'extract', percent: 5, detail: `Preparing ${file.name}...` });
  const pages = await extractPagesByExtension(file, onProgress);
  const nonEmptyPages = pages.filter((p) => p.text.trim().length > 0);
  const finalPages = nonEmptyPages.length ? pages : [{ pageNo: 1, text: '(No extractable text)' }];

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

  onProgress?.({ stage: 'done', percent: 100, detail: 'Source ready!' });
  return {
    sourceId,
    pageCount: finalPages.length,
    chunkCount: chunks.length,
  };
}
