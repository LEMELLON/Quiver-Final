// Highlightable Image Viewer (Pane 3) using Tesseract.js OCR word bounding boxes.
// Renders a transparent selectable text layer + colored highlight overlay boxes over an <img>.

import { normalizeText } from './highlighter.js';
import { recognizeImageWords } from './ocr-engine.js';

const ocrCache = new Map(); // sourceId -> Promise<{ width, height, words }>

async function runImageOcr(sourceId, url, width, height) {
  if (ocrCache.has(sourceId)) return ocrCache.get(sourceId);
  const p = (async () => {
    const words = await recognizeImageWords(url);
    return { width, height, words };
  })().catch((err) => {
    ocrCache.delete(sourceId);
    throw err;
  });
  ocrCache.set(sourceId, p);
  return p;
}

export async function renderHighlightableImage({
  url,
  sourceId,
  stageEl,
  imgEl,
  textLayerEl,
  highlightLayerEl,
  highlights = [],
  activeQuestionId = null,
  onHighlightClick,
}) {
  textLayerEl.innerHTML = '';
  highlightLayerEl.innerHTML = '';

  await new Promise((resolve, reject) => {
    imgEl.onload = () => resolve();
    imgEl.onerror = () => reject(new Error('Failed to load image'));
    imgEl.src = url;
    if (imgEl.complete && imgEl.naturalWidth > 0) resolve();
  });

  const natW = imgEl.naturalWidth || imgEl.clientWidth || 1;
  const natH = imgEl.naturalHeight || imgEl.clientHeight || 1;

  let ocr;
  try {
    ocr = await runImageOcr(sourceId || url, url, natW, natH);
  } catch {
    return; // Image still displays cleanly even if OCR CDN is unavailable
  }

  const pieces = [];
  let cursor = 0;

  for (const w of ocr.words) {
    const span = document.createElement('span');
    span.textContent = `${w.text} `;
    const leftPct = (w.bbox.x0 / natW) * 100;
    const topPct = (w.bbox.y0 / natH) * 100;
    const widthPct = Math.max(0.5, ((w.bbox.x1 - w.bbox.x0) / natW) * 100);
    const heightPct = Math.max(0.5, ((w.bbox.y1 - w.bbox.y0) / natH) * 100);
    span.style.left = `${leftPct}%`;
    span.style.top = `${topPct}%`;
    span.style.width = `${widthPct}%`;
    span.style.height = `${heightPct}%`;
    span.style.fontSize = `${Math.max(10, Math.round(((w.bbox.y1 - w.bbox.y0) / natH) * (imgEl.clientHeight || natH)))}px`;
    textLayerEl.appendChild(span);

    const norm = normalizeText(w.text);
    if (norm) {
      if (cursor > 0) cursor += 1;
      const start = cursor;
      cursor += norm.length;
      pieces.push({ span, start, end: cursor, leftPct, topPct, widthPct, heightPct });
    }
  }

  if (!highlights.length || !pieces.length) return;
  const fullLower = ocr.words.map((w) => normalizeText(w.text)).filter(Boolean).join(' ').toLowerCase();

  for (const hl of highlights) {
    const needle = normalizeText(hl.snippet).toLowerCase();
    if (!needle || needle.length < 2) continue;
    const idx = fullLower.indexOf(needle);
    if (idx === -1) continue;
    const end = idx + needle.length;
    const hits = pieces.filter((p) => p.end > idx && p.start < end);
    for (const p of hits) {
      const box = document.createElement('div');
      const isActive = Boolean(activeQuestionId && hl.qid === activeQuestionId);
      box.className = `pdf-hl-box ${hl.slotClass}${hl.tierClass ? ` ${hl.tierClass}` : ''}${isActive ? ' hl-active' : ''}`;
      box.style.left = `${p.leftPct}%`;
      box.style.top = `${p.topPct}%`;
      box.style.width = `${p.widthPct}%`;
      box.style.height = `${p.heightPct}%`;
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
  void stageEl;
}
