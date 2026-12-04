// Unified Hybrid Browser OCR Engine for Quiver
// Default (all browsers, $0 hosting): Self-hosted Tesseract.js v7 (/ocr/) with IndexedDB caching.
// Optional Local GPU Tier: Ollama PaddleOCR-VL-1.6 with 4-Layer Anti-Hallucination Shield + automatic fallback.
// Guarded for Node/Vitest and browser environments.

import { preprocessCanvasForOcr } from './ocr-preprocess.js';
import { fixExtractedText, reconstructOcrLayout } from './text-fixer.js';
import {
  GPU_OFFLOAD_POLICIES,
  getGpuOffloadPolicy,
  getOllamaKeepAliveForPolicy,
  offloadOllamaModel,
  probeOllamaGpuStatus,
} from './maker-engine/gpu-monitor.js';
import { getActiveBaseUrl } from './maker-engine/ai-provider.js';

export const OCR_ASSET_BASE = '/ocr';
export const DEFAULT_OLLAMA_OCR_MODEL = 'hf.co/PaddlePaddle/PaddleOCR-VL-1.6-GGUF';
export const LS_OCR_ENGINE = 'quiver.ocrEngine';
export const LS_OCR_OLLAMA_MODEL = 'quiver.ocrOllamaModel';
export const OCR_ENGINE_MODES = ['auto', 'tesseract', 'ollama-paddle'];

const REFUSAL_RE =
  /^(?:the image (?:contains|has|shows) no (?:discernible |readable |visible )?text|there is no (?:discernible |readable |visible )?text|no text (?:found|detected|visible|present)|i cannot (?:read|extract|transcribe)|unable to (?:read|extract|transcribe))/i;

function lsGet(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) || '' : '';
  } catch {
    return '';
  }
}

function lsSet(key, val) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function getOcrEngineMode() {
  const stored = lsGet(LS_OCR_ENGINE).trim();
  return OCR_ENGINE_MODES.includes(stored) ? stored : 'auto';
}

export function setOcrEngineMode(mode) {
  if (OCR_ENGINE_MODES.includes(mode)) {
    lsSet(LS_OCR_ENGINE, mode);
  }
}

export function getOllamaOcrModel() {
  return lsGet(LS_OCR_OLLAMA_MODEL).trim() || DEFAULT_OLLAMA_OCR_MODEL;
}

export function setOllamaOcrModel(model) {
  const clean = String(model || '').trim();
  if (clean) lsSet(LS_OCR_OLLAMA_MODEL, clean);
}

/**
 * Layer 1: Pre-OCR Visual Gate.
 * Rejects tiny icons, blank/solid-color canvases, and low-detail decorative graphics.
 */
export function analyzeImageForOcr(rgbaData, width, height) {
  if (!rgbaData || width < 120 || height < 60) {
    return {
      ok: false,
      reason: 'too-small',
      width: width || 0,
      height: height || 0,
      contrast: 0,
      edgeDensity: 0,
    };
  }

  const n = width * height;
  const gray = new Uint8Array(n);
  const hist = new Uint32Array(256);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const v = Math.round(0.299 * rgbaData[o] + 0.587 * rgbaData[o + 1] + 0.114 * rgbaData[o + 2]);
    gray[i] = v;
    hist[v]++;
  }

  const quantile = (p) => {
    let cum = 0;
    const target = p * n;
    for (let v = 0; v < 256; v++) {
      cum += hist[v];
      if (cum >= target) return v;
    }
    return 255;
  };

  const contrast = quantile(0.98) - quantile(0.02);

  let edges = 0;
  const interior = Math.max(1, (width - 1) * (height - 1));
  for (let y = 1; y < height; y++) {
    const row = y * width;
    for (let x = 1; x < width; x++) {
      const idx = row + x;
      const g = gray[idx];
      if (Math.abs(g - gray[idx - 1]) > 20 || Math.abs(g - gray[idx - width]) > 20) {
        edges++;
      }
    }
  }
  const edgeDensity = edges / interior;

  if (contrast < 25 || edgeDensity < 0.004) {
    return {
      ok: false,
      reason: 'blank-or-low-detail',
      width,
      height,
      contrast,
      edgeDensity,
    };
  }

  return {
    ok: true,
    reason: 'ok',
    width,
    height,
    contrast,
    edgeDensity,
  };
}

/**
 * Layer 4: Post-OCR Anti-Hallucination & Repetition Loop Sanitizer.
 */
export function sanitizePaddleOcrText(rawText) {
  let text = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/<\|[^|>]{1,40}\|>/g, '')
    .trim();

  if (!text) {
    return { text: '', rejected: false, truncated: false, reason: 'empty' };
  }

  if (REFUSAL_RE.test(text)) {
    return { text: '', rejected: true, truncated: false, reason: 'refusal' };
  }

  const allTokens = text.split(/\s+/).filter(Boolean);
  if (allTokens.length >= 10) {
    let bestRun = 0;
    let curRun = 0;
    let prevInt = null;
    for (const tok of allTokens) {
      const cleanTok = tok.replace(/^[,;:([]+|[,;:.)\]]+$/g, '');
      if (/^-?\d{1,6}$/.test(cleanTok)) {
        const val = parseInt(cleanTok, 10);
        if (prevInt !== null && val === prevInt + 1) {
          curRun++;
        } else {
          curRun = 1;
        }
        prevInt = val;
        if (curRun > bestRun) bestRun = curRun;
      } else {
        curRun = 0;
        prevInt = null;
      }
    }
    if (bestRun >= 10 && bestRun / allTokens.length >= 0.35) {
      return { text: '', rejected: true, truncated: false, reason: 'seq-number-loop' };
    }
  }

  const rawLines = text.split('\n');
  const nonEmptyOrig = rawLines.filter((l) => l.trim().length > 0);
  const lineFreq = new Map();
  let maxFreq = 0;
  for (const l of nonEmptyOrig) {
    const norm = l.trim().toLowerCase().replace(/\s+/g, ' ');
    if (norm.length >= 10) {
      const c = (lineFreq.get(norm) || 0) + 1;
      lineFreq.set(norm, c);
      if (c > maxFreq) maxFreq = c;
    }
  }
  if (nonEmptyOrig.length >= 6 && maxFreq >= 6 && maxFreq / nonEmptyOrig.length > 0.6) {
    return { text: '', rejected: true, truncated: false, reason: 'line-loop' };
  }

  let truncated = false;
  let consecCount = 0;
  let lastNorm = null;
  let cutIndex = rawLines.length;
  for (let i = 0; i < rawLines.length; i++) {
    const norm = rawLines[i].trim().toLowerCase().replace(/\s+/g, ' ');
    if (norm.length >= 10 && norm === lastNorm) {
      consecCount++;
      if (consecCount >= 4) {
        cutIndex = i - (consecCount - 2);
        truncated = true;
        break;
      }
    } else {
      lastNorm = norm.length >= 10 ? norm : null;
      consecCount = norm.length >= 10 ? 1 : 0;
    }
  }

  if (truncated) {
    text = rawLines.slice(0, Math.max(0, cutIndex)).join('\n').trim();
  }

  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 25) {
    let ngramCutWordIdx = -1;
    for (let i = 0; i <= words.length - 25; i++) {
      const gram = words.slice(i, i + 5).join(' ').toLowerCase();
      let repeats = 1;
      for (let j = i + 5; j <= words.length - 5; j += 5) {
        if (words.slice(j, j + 5).join(' ').toLowerCase() === gram) {
          repeats++;
        } else {
          break;
        }
      }
      if (repeats >= 5) {
        ngramCutWordIdx = i + 5;
        truncated = true;
        break;
      }
    }
    if (ngramCutWordIdx !== -1) {
      text = words.slice(0, ngramCutWordIdx).join(' ').trim();
    }
  }

  return {
    text,
    rejected: false,
    truncated,
    reason: truncated ? 'loop-truncated' : 'ok',
  };
}

/**
 * Extracts normalized word boxes from both Tesseract v5 (flat data.words)
 * and Tesseract v7 (nested data.blocks -> paragraphs -> lines -> words).
 */
export function extractWordsFromTesseractData(data) {
  if (!data || typeof data !== 'object') return [];
  const normalizeWord = (w) => ({
    text: String(w?.text || '').trim(),
    bbox: w?.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 },
  });

  if (Array.isArray(data.words) && data.words.length > 0) {
    return data.words.map(normalizeWord).filter((w) => w.text.length > 0);
  }

  const out = [];
  for (const block of data.blocks || []) {
    for (const para of block?.paragraphs || []) {
      for (const line of para?.lines || []) {
        for (const word of line?.words || []) {
          const nw = normalizeWord(word);
          if (nw.text.length > 0) out.push(nw);
        }
      }
    }
  }
  return out;
}

// --- Self-Hosted Browser Tesseract.js v7 Singleton ---

let tesseractScriptPromise = null;
let sharedWorkerPromise = null;
let activeProgressCb = null;

function formatTesseractProgress(m) {
  if (!m || typeof m !== 'object') return null;
  const pct = typeof m.progress === 'number' ? Math.round(Math.max(0, Math.min(1, m.progress)) * 100) : null;
  const status = String(m.status || '').toLowerCase();
  if (status.includes('traineddata') || status.includes('language')) {
    return {
      phase: 'download',
      progress: m.progress ?? 0,
      detail: pct !== null ? `Downloading OCR weights (${pct}%)...` : 'Downloading OCR weights...',
    };
  }
  if (status.includes('loading tesseract core')) {
    return {
      phase: 'download',
      progress: m.progress ?? 0,
      detail: pct !== null ? `Loading OCR WASM core (${pct}%)...` : 'Loading OCR WASM core...',
    };
  }
  if (status.includes('initializing')) {
    return {
      phase: 'init',
      progress: m.progress ?? 0,
      detail: pct !== null ? `Initializing OCR engine (${pct}%)...` : 'Initializing OCR engine...',
    };
  }
  if (status.includes('recognizing text')) {
    return {
      phase: 'recognize',
      progress: m.progress ?? 0,
      detail: pct !== null ? `OCR recognizing text (${pct}%)...` : 'OCR recognizing text...',
    };
  }
  return null;
}

export function loadSelfHostedTesseract(assetBase = OCR_ASSET_BASE) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Tesseract browser loader requires a DOM environment'));
  }
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tesseractScriptPromise) {
    const src = `${assetBase.replace(/\/$/, '')}/tesseract.min.js`;
    tesseractScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing && window.Tesseract) {
        resolve(window.Tesseract);
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Tesseract.js failed to initialize')));
      s.onerror = () => {
        tesseractScriptPromise = null;
        reject(new Error(`Failed to load self-hosted OCR script: ${src}`));
      };
      document.head.appendChild(s);
    });
  }
  return tesseractScriptPromise;
}

export async function getSharedTesseractWorker(onProgress, assetBase = OCR_ASSET_BASE) {
  if (onProgress) activeProgressCb = onProgress;
  if (!sharedWorkerPromise) {
    const base = assetBase.replace(/\/$/, '');
    sharedWorkerPromise = (async () => {
      const Tesseract = await loadSelfHostedTesseract(base);
      return Tesseract.createWorker('eng', 1, {
        workerPath: `${base}/worker.min.js`,
        corePath: `${base}/core`,
        langPath: `${base}/lang`,
        gzip: true,
        workerBlobURL: false,
        logger: (m) => {
          const evt = formatTesseractProgress(m);
          if (evt && activeProgressCb) {
            try {
              activeProgressCb(evt);
            } catch {
              // ignore UI listener errors
            }
          }
        },
      });
    })().catch((err) => {
      sharedWorkerPromise = null;
      throw err;
    });
  }
  return sharedWorkerPromise;
}

export async function terminateSharedOcrWorker() {
  const p = sharedWorkerPromise;
  sharedWorkerPromise = null;
  activeProgressCb = null;
  if (!p) return;
  try {
    const w = await p;
    if (w && typeof w.terminate === 'function') {
      await w.terminate();
    }
  } catch {
    // ignore cleanup errors
  }
}

function readIdbObjectStoreKeys(dbName, storeName) {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName);
      req.onerror = () => resolve([]);
      req.onupgradeneeded = () => {
        try { req.transaction?.abort(); } catch { /* ignore */ }
        resolve([]);
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve([]);
            return;
          }
          const tx = db.transaction(storeName, 'readonly');
          const store = tx.objectStore(storeName);
          const keysReq = store.getAllKeys();
          keysReq.onsuccess = () => {
            const keys = Array.isArray(keysReq.result) ? keysReq.result.map(String) : [];
            db.close();
            resolve(keys);
          };
          keysReq.onerror = () => {
            db.close();
            resolve([]);
          };
        } catch {
          try { db.close(); } catch { /* ignore */ }
          resolve([]);
        }
      };
    } catch {
      resolve([]);
    }
  });
}

export async function checkOcrModelCached() {
  if (typeof indexedDB === 'undefined') {
    return { cached: false, source: 'none' };
  }
  try {
    const candidateDbs = [];
    if (typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      for (const d of dbs || []) {
        if (d?.name && /keyval|tesseract/i.test(d.name)) {
          candidateDbs.push(d.name);
        }
      }
    }
    if (!candidateDbs.includes('keyval-store')) candidateDbs.push('keyval-store');
    for (const dbName of candidateDbs) {
      const keys = await readIdbObjectStoreKeys(dbName, 'keyval');
      if (keys.some((k) => /eng\.traineddata/i.test(k))) {
        return { cached: true, source: 'indexeddb' };
      }
    }
  } catch {
    // ignore IndexedDB inspection errors
  }
  return { cached: false, source: 'none' };
}

export async function preDownloadOcrModel({ onProgress, assetBase = OCR_ASSET_BASE } = {}) {
  try {
    await getSharedTesseractWorker(onProgress, assetBase);
    onProgress?.({ phase: 'ready', progress: 1, detail: 'OCR weights cached offline.' });
    return { ok: true, cached: true };
  } catch (err) {
    return { ok: false, cached: false, error: err?.message || String(err) };
  }
}

// --- Local Ollama PaddleOCR-VL Detection & Inference ---

function normalizeOllamaOrigin(baseUrl = 'http://localhost:11434') {
  let url = String(baseUrl || 'http://localhost:11434').trim();
  if (!url) url = 'http://localhost:11434';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  url = url.replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '');
  return url;
}

export async function detectOllamaPaddleOcr(
  baseUrl = getActiveBaseUrl() || 'http://localhost:11434',
  { fetchImpl = typeof fetch !== 'undefined' ? fetch : null, timeoutMs = 1500, targetModel = getOllamaOcrModel() } = {}
) {
  const origin = normalizeOllamaOrigin(baseUrl);
  const status = await probeOllamaGpuStatus(origin, { fetchImpl, timeoutMs });
  if (!status.reachable) {
    return { reachable: false, available: false, modelName: null, origin };
  }
  const installed = Array.isArray(status.installed) ? status.installed : [];
  const exact = installed.find((m) => String(m.name || '').toLowerCase() === String(targetModel || '').toLowerCase());
  const fuzzy = exact || installed.find((m) => /paddleocr/i.test(String(m.name || '')));
  return {
    reachable: true,
    available: Boolean(fuzzy),
    modelName: fuzzy ? fuzzy.name : null,
    origin,
  };
}

export async function recognizeWithOllamaPaddle(
  base64Png,
  {
    baseUrl = getActiveBaseUrl() || 'http://localhost:11434',
    model = getOllamaOcrModel(),
    timeoutMs = 60000,
    keepAlive = getOllamaKeepAliveForPolicy(getGpuOffloadPolicy()),
    fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
    prompt = 'OCR:',
  } = {}
) {
  if (!fetchImpl || !base64Png) {
    return { ok: false, reason: 'unavailable' };
  }
  const origin = normalizeOllamaOrigin(baseUrl);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(`${origin}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        keep_alive: keepAlive,
        messages: [{ role: 'user', content: prompt, images: [base64Png] }],
        options: {
          temperature: 0,
          repeat_penalty: 1.15,
          num_predict: 1536,
        },
      }),
      signal: controller?.signal,
    });
    if (timeoutId) clearTimeout(timeoutId);
    if (!res || !res.ok) {
      return { ok: false, reason: `http-${res?.status || 'error'}` };
    }
    const data = await res.json();
    const raw = data?.message?.content || '';
    const sanitized = sanitizePaddleOcrText(raw);
    if (sanitized.rejected) {
      return { ok: false, reason: sanitized.reason };
    }
    return { ok: true, text: sanitized.text, truncated: sanitized.truncated };
  } catch (err) {
    if (timeoutId) clearTimeout(timeoutId);
    return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network-error' };
  }
}

function cloneCanvasForTesseract(srcCanvas) {
  if (typeof document === 'undefined') return srcCanvas;
  const copy = document.createElement('canvas');
  copy.width = srcCanvas.width;
  copy.height = srcCanvas.height;
  const ctx = copy.getContext('2d');
  if (ctx) ctx.drawImage(srcCanvas, 0, 0);
  return copy;
}

async function decodeBlobToCanvas(blob, maxWidth = 1600) {
  if (typeof document === 'undefined') return null;
  let bitmap = null;
  let img = null;
  let objUrl = null;
  try {
    let w = 0;
    let h = 0;
    let drawSource = null;
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob);
      w = bitmap.width;
      h = bitmap.height;
      drawSource = bitmap;
    } else if (typeof URL !== 'undefined' && typeof Image !== 'undefined') {
      objUrl = URL.createObjectURL(blob);
      img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = objUrl;
      });
      w = img.naturalWidth || img.width;
      h = img.naturalHeight || img.height;
      drawSource = img;
    }
    if (!drawSource || !w || !h) return null;
    const scale = w > maxWidth ? maxWidth / w : 1;
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(drawSource, 0, 0, targetW, targetH);
    return canvas;
  } catch {
    return null;
  } finally {
    try { bitmap?.close?.(); } catch { /* ignore */ }
    if (objUrl) {
      try { URL.revokeObjectURL(objUrl); } catch { /* ignore */ }
    }
  }
}

/**
 * Unified OCR session used by doc-ingest.js (PDF, PPTX, DOCX, Images).
 */
export function createOcrSession({
  onProgress,
  mode = getOcrEngineMode(),
  baseUrl = getActiveBaseUrl() || 'http://localhost:11434',
  ollamaModel = getOllamaOcrModel(),
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  tesseractAdapter = null,
} = {}) {
  const stats = {
    engineUsed: 'none',
    paddleCalls: 0,
    tesseractCalls: 0,
    skippedVisual: 0,
    fallbacks: 0,
  };

  let enginePlanPromise = null;
  let usedPaddleModel = null;

  async function resolveEnginePlan() {
    if (!enginePlanPromise) {
      enginePlanPromise = (async () => {
        if (mode === 'tesseract') {
          return { usePaddle: false, origin: null, modelName: null };
        }
        const probe = await detectOllamaPaddleOcr(baseUrl, { fetchImpl, targetModel: ollamaModel });
        if (probe.available && probe.modelName) {
          return { usePaddle: true, origin: probe.origin, modelName: probe.modelName };
        }
        return { usePaddle: false, origin: null, modelName: null };
      })();
    }
    return enginePlanPromise;
  }

  async function runTesseractRecognize(source) {
    stats.tesseractCalls++;
    if (stats.engineUsed === 'none') stats.engineUsed = 'tesseract';
    else if (stats.engineUsed === 'ollama-paddle') stats.engineUsed = 'hybrid-fallback';

    if (tesseractAdapter) {
      const data = await tesseractAdapter(source, onProgress);
      return fixExtractedText(reconstructOcrLayout(data));
    }
    const worker = await getSharedTesseractWorker(onProgress);
    if (onProgress) activeProgressCb = onProgress;
    const result = await worker.recognize(source, undefined, { blocks: true });
    return fixExtractedText(reconstructOcrLayout(result?.data));
  }

  async function recognizeCanvas(canvas, { skipVisualGate = false } = {}) {
    if (!canvas || !canvas.width || !canvas.height) return '';

    if (!skipVisualGate) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const gate = analyzeImageForOcr(imgData.data, canvas.width, canvas.height);
        if (!gate.ok) {
          stats.skippedVisual++;
          return '';
        }
      }
    }

    const plan = await resolveEnginePlan();
    if (plan.usePaddle) {
      stats.paddleCalls++;
      usedPaddleModel = plan.modelName;
      if (stats.engineUsed === 'none') stats.engineUsed = 'ollama-paddle';
      onProgress?.({ phase: 'recognize', progress: 0.5, detail: `PaddleOCR-VL (${plan.modelName})...` });
      const dataUrl = typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
      const base64Png = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      if (base64Png) {
        const res = await recognizeWithOllamaPaddle(base64Png, {
          baseUrl: plan.origin,
          model: plan.modelName,
          fetchImpl,
        });
        if (res.ok) {
          return fixExtractedText(res.text);
        }
      }
      stats.fallbacks++;
    }

    // Clone before Otsu binarization so the caller's canvas stays clean if reused
    const workCanvas = cloneCanvasForTesseract(canvas);
    try {
      preprocessCanvasForOcr(workCanvas);
      return await runTesseractRecognize(workCanvas);
    } finally {
      if (workCanvas !== canvas) {
        workCanvas.width = 0;
        workCanvas.height = 0;
      }
    }
  }

  async function recognizeBlob(blob, { skipVisualGate = false } = {}) {
    if (!blob) return '';
    const canvas = await decodeBlobToCanvas(blob);
    if (canvas) {
      try {
        return await recognizeCanvas(canvas, { skipVisualGate });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    return runTesseractRecognize(blob);
  }

  async function finish() {
    if (usedPaddleModel && getGpuOffloadPolicy() !== GPU_OFFLOAD_POLICIES.KEEP_WARM) {
      await offloadOllamaModel(usedPaddleModel, baseUrl, { fetchImpl }).catch(() => {});
    }
  }

  return {
    recognizeCanvas,
    recognizeBlob,
    getStats: () => ({ ...stats }),
    finish,
  };
}

/**
 * Word-bounding-box OCR helper for Highlightable Image Viewer (Pane 3).
 */
export async function recognizeImageWords(url, { onProgress, assetBase = OCR_ASSET_BASE } = {}) {
  const worker = await getSharedTesseractWorker(onProgress, assetBase);
  if (onProgress) activeProgressCb = onProgress;
  const res = await worker.recognize(url, undefined, { blocks: true });
  return extractWordsFromTesseractData(res?.data);
}
