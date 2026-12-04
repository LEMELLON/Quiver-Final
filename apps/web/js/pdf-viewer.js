// PDF Visual Viewer (Pane 3) using PDF.js 3.11.174
// Renders <canvas> with DPR scaling, zoom, selectable text layer, and colored highlight overlay boxes.

import { normalizeText } from './highlighter.js';

const PDFJS_WORKER_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const TESSERACT_CDN_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

const docCache = new Map(); // signedUrl -> Promise<PDFDocumentProxy>
const pdfOcrCache = new Map(); // `${url}:${pageNumber}` -> Promise<{ text, words }>
let tesseractLoadPromise = null;
let currentRenderTask = null;
let currentThumbTask = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_CDN_SRC;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) {
        resolve(window.Tesseract);
      } else {
        tesseractLoadPromise = null;
        reject(new Error('Tesseract.js loaded but window.Tesseract is unavailable'));
      }
    };
    script.onerror = () => {
      tesseractLoadPromise = null;
      reject(new Error('Failed to load Tesseract.js'));
    };
    document.head.appendChild(script);
  });
  return tesseractLoadPromise;
}

export async function ocrPdfPageCanvas(cacheKey, canvasEl) {
  if (pdfOcrCache.has(cacheKey)) {
    return pdfOcrCache.get(cacheKey);
  }
  const promise = (async () => {
    const Tesseract = await loadTesseract();
    const res = await Tesseract.recognize(canvasEl, 'eng');
    const rawWords = Array.isArray(res?.data?.words) ? res.data.words : [];
    const words = rawWords
      .filter((w) => w && typeof w.text === 'string' && w.text.trim().length > 0 && w.bbox)
      .map((w) => ({
        text: w.text.trim(),
        bbox: w.bbox,
      }));
    return {
      text: res?.data?.text || '',
      words,
    };
  })().catch((err) => {
    pdfOcrCache.delete(cacheKey);
    throw err;
  });
  pdfOcrCache.set(cacheKey, promise);
  return promise;
}

export async function extractPdfPageOcrText(url, pageNumber) {
  const pdfDoc = await loadPdfDocument(url);
  const clampedPage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));
  const page = await pdfDoc.getPage(clampedPage);
  const baseVp = page.getViewport({ scale: 1 });
  const scale = Math.min(1.75, 1600 / Math.max(1, baseVp.width));
  const viewport = page.getViewport({ scale });

  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = Math.round(viewport.width);
  offscreenCanvas.height = Math.round(viewport.height);
  const ctx = offscreenCanvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;

  const res = await ocrPdfPageCanvas(`${url}:${pageNumber}`, offscreenCanvas);
  return String(res?.text || '').trim();
}

function ensurePdfJs() {
  const lib = window.pdfjsLib;
  if (!lib) throw new Error('PDF.js library not loaded');
  if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) {
    lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
  }
  return lib;
}

export async function loadPdfDocument(url) {
  const pdfjsLib = ensurePdfJs();
  if (docCache.has(url)) return docCache.get(url);
  const promise = pdfjsLib.getDocument({ url, withCredentials: false }).promise.catch((err) => {
    docCache.delete(url);
    throw err;
  });
  docCache.set(url, promise);
  return promise;
}

/**
 * Renders a PDF page into `#pdfStage` with canvas + DPR scaling + selectable textLayer + highlight boxes.
 */
export async function renderPdfPage({
  url,
  pageNumber = 1,
  zoom = 1,
  stageEl,
  canvasEl,
  textLayerEl,
  highlightLayerEl,
  maxWidth = 680,
  highlights = [], // [{ snippet, slotClass, tierClass, qid, highlightId, title }]
  activeQuestionId = null,
  onHighlightClick,
}) {
  const pdfjsLib = ensurePdfJs();
  const pdfDoc = await loadPdfDocument(url);
  const clampedPage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));
  const page = await pdfDoc.getPage(clampedPage);

  if (currentRenderTask) {
    try {
      currentRenderTask.cancel();
    } catch {
      // ignore cancellation error
    }
    currentRenderTask = null;
  }

  const baseViewport = page.getViewport({ scale: 1 });
  const fitScale = (maxWidth / baseViewport.width) * zoom;
  const viewport = page.getViewport({ scale: fitScale });
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

  stageEl.style.width = `${Math.round(viewport.width)}px`;
  stageEl.style.height = `${Math.round(viewport.height)}px`;

  canvasEl.width = Math.round(viewport.width * dpr);
  canvasEl.height = Math.round(viewport.height * dpr);
  canvasEl.style.width = `${Math.round(viewport.width)}px`;
  canvasEl.style.height = `${Math.round(viewport.height)}px`;

  const ctx = canvasEl.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  currentRenderTask = page.render({ canvasContext: ctx, viewport });
  await currentRenderTask.promise;
  currentRenderTask = null;

  // Render selectable transparent text layer
  textLayerEl.innerHTML = '';
  textLayerEl.style.width = `${Math.round(viewport.width)}px`;
  textLayerEl.style.height = `${Math.round(viewport.height)}px`;
  textLayerEl.style.setProperty('--scale-factor', String(viewport.scale));

  const textContent = await page.getTextContent();
  const nonWsCharCount = (textContent?.items || []).reduce(
    (sum, item) => sum + String(item?.str || '').replace(/\s+/g, '').length,
    0
  );

  if (nonWsCharCount < 15) {
    try {
      const ocr = await ocrPdfPageCanvas(`${url}:${clampedPage}`, canvasEl);
      const cw = canvasEl.width || 1;
      const ch = canvasEl.height || 1;
      const displayHeight = Math.round(viewport.height) || ch;
      for (const word of ocr?.words || []) {
        const { x0 = 0, y0 = 0, x1 = 0, y1 = 0 } = word.bbox || {};
        const span = document.createElement('span');
        span.textContent = word.text;
        span.style.position = 'absolute';
        span.style.left = `${(x0 / cw) * 100}%`;
        span.style.top = `${(y0 / ch) * 100}%`;
        span.style.width = `${Math.max(0, ((x1 - x0) / cw) * 100)}%`;
        span.style.height = `${Math.max(0, ((y1 - y0) / ch) * 100)}%`;
        const boxHeightPx = ((y1 - y0) / ch) * displayHeight;
        span.style.fontSize = `${Math.max(8, Math.round(boxHeightPx * 0.85))}px`;
        span.style.lineHeight = '1';
        span.style.color = 'transparent';
        span.style.whiteSpace = 'nowrap';
        span.style.userSelect = 'text';
        textLayerEl.appendChild(span);
      }
    } catch (err) {
      console.warn('PDF page OCR failed:', err);
    }
  } else if (typeof pdfjsLib.renderTextLayer === 'function') {
    const task = pdfjsLib.renderTextLayer({
      textContentSource: textContent,
      container: textLayerEl,
      viewport,
      textDivs: [],
    });
    if (task && task.promise) await task.promise;
  } else {
    // Fallback span positioning
    for (const item of textContent.items) {
      if (!item.str) continue;
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const span = document.createElement('span');
      span.textContent = item.str;
      const fontHeight = Math.hypot(tx[2], tx[3]) || 12;
      span.style.left = `${tx[4]}px`;
      span.style.top = `${tx[5] - fontHeight}px`;
      span.style.fontSize = `${fontHeight}px`;
      textLayerEl.appendChild(span);
    }
  }

  // Render colored highlight overlay boxes over matching textLayer spans
  renderPdfHighlightBoxes({
    textLayerEl,
    highlightLayerEl,
    highlights,
    activeQuestionId,
    onHighlightClick,
  });

  return { numPages: pdfDoc.numPages, pageNumber: clampedPage };
}

function findFuzzySpanRange(fullLower, needle) {
  const exact = fullLower.indexOf(needle);
  if (exact !== -1) return { start: exact, end: exact + needle.length };

  const hayChars = [];
  const hayMap = [];
  let lastSpace = true;
  for (let i = 0; i < fullLower.length; i++) {
    const ch = fullLower[i];
    if (/[\p{L}\p{N}]/u.test(ch)) {
      hayChars.push(ch);
      hayMap.push(i);
      lastSpace = false;
    } else if (!lastSpace && hayChars.length) {
      hayChars.push(' ');
      hayMap.push(i);
      lastSpace = true;
    }
  }
  const strippedHay = hayChars.join('').trimEnd();
  const strippedNeedle = needle.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (strippedNeedle.length < 2) return null;

  const sIdx = strippedHay.indexOf(strippedNeedle);
  if (sIdx !== -1 && hayMap[sIdx] != null && hayMap[sIdx + strippedNeedle.length - 1] != null) {
    return { start: hayMap[sIdx], end: hayMap[sIdx + strippedNeedle.length - 1] + 1 };
  }

  // Tier-3 space-collapsed fallback: matches across split-span PDF kerning
  // ("discre tionary" <-> "discretionary") AND glued tokens ("examineall" <-> "examine all")
  const noSpaceChars = [];
  const noSpaceMap = [];
  for (let i = 0; i < fullLower.length; i++) {
    const ch = fullLower[i];
    if (/[\p{L}\p{N}]/u.test(ch)) {
      noSpaceChars.push(ch);
      noSpaceMap.push(i);
    }
  }
  const noSpaceHay = noSpaceChars.join('');
  const noSpaceNeedle = needle.replace(/[^\p{L}\p{N}]/gu, '');
  if (noSpaceNeedle.length < 4) return null;

  const nsIdx = noSpaceHay.indexOf(noSpaceNeedle);
  if (nsIdx !== -1 && noSpaceMap[nsIdx] != null && noSpaceMap[nsIdx + noSpaceNeedle.length - 1] != null) {
    return { start: noSpaceMap[nsIdx], end: noSpaceMap[nsIdx + noSpaceNeedle.length - 1] + 1 };
  }
  return null;
}

function renderPdfHighlightBoxes({
  textLayerEl,
  highlightLayerEl,
  highlights,
  activeQuestionId,
  onHighlightClick,
}) {
  highlightLayerEl.innerHTML = '';
  if (!highlights.length) return;

  const rawSpans = Array.from(textLayerEl.querySelectorAll('span')).filter((s) => s.textContent.trim().length > 0);
  if (!rawSpans.length) return;

  // Sort spans into visual reading order (top-to-bottom, left-to-right) so PDF
  // footers emitted early in the content stream are never matched before body text.
  const spanEntries = rawSpans.map((span) => ({ span, rect: span.getBoundingClientRect() }));
  spanEntries.sort((a, b) => {
    const rowDiff = Math.round((a.rect.top - b.rect.top) / 4);
    if (rowDiff !== 0) return rowDiff;
    return a.rect.left - b.rect.left;
  });

  // Build normalized string from visually ordered textLayer spans
  const pieces = [];
  let cursor = 0;
  for (const { span, rect } of spanEntries) {
    const txt = normalizeText(span.textContent);
    if (!txt) continue;
    if (cursor > 0) cursor += 1; // space separator
    const start = cursor;
    cursor += txt.length;
    pieces.push({ span, rect, start, end: cursor, txt });
  }
  const fullNorm = pieces.map((p) => p.txt).join(' ');
  const fullLower = fullNorm.toLowerCase();
  const layerRect = highlightLayerEl.getBoundingClientRect();

  for (const hl of highlights) {
    const needle = normalizeText(hl.snippet).toLowerCase();
    if (!needle || needle.length < 2) continue;
    const match = findFuzzySpanRange(fullLower, needle);
    if (!match) continue;

    const hitSpans = pieces.filter((p) => p.end > match.start && p.start < match.end);
    for (const p of hitSpans) {
      const r = p.rect;
      if (!r.width || !r.height) continue;
      const box = document.createElement('div');
      const isActive = Boolean(activeQuestionId && hl.qid === activeQuestionId);
      box.className = `pdf-hl-box ${hl.slotClass}${hl.tierClass ? ` ${hl.tierClass}` : ''}${isActive ? ' hl-active' : ''}`;
      box.style.left = `${r.left - layerRect.left}px`;
      box.style.top = `${r.top - layerRect.top}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
      if (hl.title) box.title = hl.title;
      if (hl.qid) box.dataset.qid = hl.qid;
      if (hl.highlightId) box.dataset.highlightId = hl.highlightId;
      if (onHighlightClick) {
        box.addEventListener('click', (e) => {
          e.stopPropagation();
          onHighlightClick(hl);
        });
      }
      highlightLayerEl.appendChild(box);
    }
  }
  highlightLayerEl.classList.toggle(
    'has-active-hl',
    Boolean(activeQuestionId && highlightLayerEl.querySelector('.pdf-hl-box.hl-active'))
  );
}

export function syncActivePdfHighlight(highlightLayerEl, activeQuestionId) {
  if (!highlightLayerEl) return;
  let hasActive = false;
  highlightLayerEl.querySelectorAll('.pdf-hl-box').forEach((box) => {
    const isActive = Boolean(activeQuestionId && box.dataset.qid === activeQuestionId);
    box.classList.toggle('hl-active', isActive);
    if (isActive) hasActive = true;
  });
  highlightLayerEl.classList.toggle('has-active-hl', hasActive);
}

/**
 * Renders a fast lightweight PDF page thumbnail onto a <canvas> without text or highlight layers.
 */
export async function renderPdfThumbnail({ url, pageNumber = 1, canvasEl, maxWidth = 360 }) {
  const pdfDoc = await loadPdfDocument(url);
  const clampedPage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));
  const page = await pdfDoc.getPage(clampedPage);

  if (currentThumbTask) {
    try {
      currentThumbTask.cancel();
    } catch {
      // ignore cancellation error
    }
    currentThumbTask = null;
  }

  const baseViewport = page.getViewport({ scale: 1 });
  const scale = maxWidth / Math.max(1, baseViewport.width);
  const viewport = page.getViewport({ scale });
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

  canvasEl.width = Math.round(viewport.width * dpr);
  canvasEl.height = Math.round(viewport.height * dpr);
  canvasEl.style.width = `${Math.round(viewport.width)}px`;
  canvasEl.style.height = `${Math.round(viewport.height)}px`;

  const ctx = canvasEl.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const task = page.render({ canvasContext: ctx, viewport });
  currentThumbTask = task;
  try {
    await task.promise;
  } finally {
    if (currentThumbTask === task) {
      currentThumbTask = null;
    }
  }

  return { numPages: pdfDoc.numPages, pageNumber: clampedPage };
}
