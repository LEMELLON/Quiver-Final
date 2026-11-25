// PDF Visual Viewer (Pane 3) using PDF.js 3.11.174
// Renders <canvas> with DPR scaling, zoom, selectable text layer, and colored highlight overlay boxes.

import { normalizeText } from './highlighter.js';

const PDFJS_WORKER_SRC = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const docCache = new Map(); // signedUrl -> Promise<PDFDocumentProxy>
let currentRenderTask = null;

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
  highlights = [], // [{ snippet, slotClass, qid, highlightId, title }]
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
  if (typeof pdfjsLib.renderTextLayer === 'function') {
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
    stageEl,
    textLayerEl,
    highlightLayerEl,
    highlights,
    onHighlightClick,
  });

  return { numPages: pdfDoc.numPages, pageNumber: clampedPage };
}

function renderPdfHighlightBoxes({
  stageEl,
  textLayerEl,
  highlightLayerEl,
  highlights,
  onHighlightClick,
}) {
  highlightLayerEl.innerHTML = '';
  if (!highlights.length) return;

  const spans = Array.from(textLayerEl.querySelectorAll('span')).filter((s) => s.textContent.trim().length > 0);
  if (!spans.length) return;

  // Build normalized string from textLayer spans
  const pieces = [];
  let cursor = 0;
  for (const span of spans) {
    const txt = normalizeText(span.textContent);
    if (!txt) continue;
    if (cursor > 0) cursor += 1; // space separator
    const start = cursor;
    cursor += txt.length;
    pieces.push({ span, start, end: cursor, txt });
  }
  const fullNorm = pieces.map((p) => p.txt).join(' ');
  const fullLower = fullNorm.toLowerCase();
  const stageRect = stageEl.getBoundingClientRect();

  for (const hl of highlights) {
    const needle = normalizeText(hl.snippet).toLowerCase();
    if (!needle || needle.length < 2) continue;
    const matchStart = fullLower.indexOf(needle);
    if (matchStart === -1) continue;
    const matchEnd = matchStart + needle.length;

    const hitSpans = pieces.filter((p) => p.end > matchStart && p.start < matchEnd);
    for (const p of hitSpans) {
      const r = p.span.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const box = document.createElement('div');
      box.className = `pdf-hl-box ${hl.slotClass}`;
      box.style.left = `${r.left - stageRect.left}px`;
      box.style.top = `${r.top - stageRect.top}px`;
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
}
