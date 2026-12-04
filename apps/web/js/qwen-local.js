// In-browser Qwen engine (WebLLM / WebGPU in a Web Worker).
// Guarded for Node/Vitest and browser environments.

const WEBLLM_VERSION = '0.2.85';
const WEBLLM_CDN_URL = `https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@${WEBLLM_VERSION}/+esm`;
const QWEN_WORKER_URL = new URL('./qwen-worker.js', import.meta.url);

const LS_PRESET_KEY = 'quiver.qwenBrowserModel';

const QWEN_PRESETS = {
  small: {
    key: 'small', label: 'Qwen2.5 0.5B — lightweight AQG (lower distractor quality)', params: '0.5B',
    idF16: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', idF32: 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC',
    vramMB: 945, contextWindow: 4096,
  },
  medium: {
    key: 'medium', label: 'Qwen2.5 1.5B — balanced (recommended minimum)', params: '1.5B',
    idF16: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', idF32: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC',
    vramMB: 1630, contextWindow: 4096,
  },
  large: {
    key: 'large', label: 'Qwen2.5 3B — better quality, slower', params: '3B',
    idF16: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', idF32: 'Qwen2.5-3B-Instruct-q4f32_1-MLC',
    vramMB: 2505, contextWindow: 4096,
  },
  xlarge: {
    key: 'xlarge', label: 'Qwen2.5 7B — best quality, needs strong GPU', params: '7B',
    idF16: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', idF32: 'Qwen2.5-7B-Instruct-q4f32_1-MLC',
    vramMB: 5107, contextWindow: 4096,
  },
};
const PRESET_ORDER = ['small', 'medium', 'large', 'xlarge'];

function formatPresetLabel(preset) {
  const gb = preset.vramMB >= 1000 ? `${(preset.vramMB / 1024).toFixed(1)} GB` : `${preset.vramMB} MB`;
  return `${preset.label} (~${gb} VRAM)`;
}

function lsGet(key) { try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; } catch { return null; } }
function lsSet(key, val) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val); } catch { /* ignore */ } }

function isLikelyMobileDevice() {
  try {
    if (typeof navigator === 'undefined') return false;
    if (navigator.userAgentData?.mobile) return true;
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')) return true;
    if (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4) return true;
  } catch { /* ignore */ }
  return false;
}

function getSelectedQwenPresetKey() {
  const stored = lsGet(LS_PRESET_KEY);
  if (stored && QWEN_PRESETS[stored]) return stored;
  return isLikelyMobileDevice() ? 'small' : 'medium';
}

function setSelectedQwenPresetKey(key) {
  if (QWEN_PRESETS[key]) lsSet(LS_PRESET_KEY, key);
}

let adapterInfoCache = null;

async function probeAdapter() {
  if (adapterInfoCache) return adapterInfoCache;
  let info;
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      info = { webgpu: false, shaderF16: false, reason: 'This browser does not expose WebGPU (navigator.gpu is missing).' };
    } else {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        info = { webgpu: false, shaderF16: false, reason: 'WebGPU is present but no GPU adapter is available.' };
      } else {
        info = { webgpu: true, shaderF16: Boolean(adapter.features?.has?.('shader-f16')), reason: '' };
      }
    }
  } catch (e) {
    info = { webgpu: false, shaderF16: false, reason: `WebGPU check failed: ${e?.message || e}` };
  }
  if (info.webgpu) adapterInfoCache = info;
  return info;
}

async function detectQwenCapabilities() {
  const info = await probeAdapter();
  const reason = info.webgpu
    ? ''
    : `${info.reason} In-browser Qwen needs WebGPU (recent Chrome/Edge, or Safari 18+).`;
  return { webgpu: info.webgpu, shaderF16: info.shaderF16, mobile: isLikelyMobileDevice(), reason };
}

async function getQwenModelIdForSelection(presetKey = getSelectedQwenPresetKey()) {
  const preset = QWEN_PRESETS[presetKey] || QWEN_PRESETS.medium;
  const info = await probeAdapter();
  return info.shaderF16 ? preset.idF16 : preset.idF32;
}

let webllmPromise = null;
function loadWebLlmModule() {
  if (!webllmPromise) {
    webllmPromise = (async () => {
      let customUrl = null;
      try {
        if (typeof window !== 'undefined' && window.__QUIVER_WEBLLM_URL__) {
          customUrl = window.__QUIVER_WEBLLM_URL__;
        }
      } catch {
        // ignore
      }

      if (customUrl) {
        try {
          return await import(/* webpackIgnore: true */ customUrl);
        } catch {
          // fall back to cdn
        }
      }

      return await import(/* webpackIgnore: true */ WEBLLM_CDN_URL);
    })().catch((err) => {
      webllmPromise = null;
      throw makeError(`Could not download WebLLM (${err?.message || err}). Check your connection and try again.`);
    });
  }
  return webllmPromise;
}

// Cross-Tab WebGPU Coordination via BroadcastChannel
const TAB_ID = Math.random().toString(36).slice(2);
const crossTabChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('quiver-gpu-vram-v1') : null;
const otherTabModels = new Map(); // tabId -> { presetKey, modelId, vramMB, updatedAt }
const crossTabListeners = new Set();

if (crossTabChannel) {
  crossTabChannel.onmessage = (event) => {
    const data = event.data;
    if (!data || !data.type) return;
    const tabId = data.tabId;
    if (!tabId || tabId === TAB_ID) return;

    if (data.type === 'gpu_loaded') {
      otherTabModels.set(tabId, {
        presetKey: data.presetKey,
        modelId: data.modelId,
        vramMB: data.vramMB || 0,
        updatedAt: Date.now(),
      });
      notifyCrossTabChange();
    } else if (data.type === 'gpu_unloaded') {
      otherTabModels.delete(tabId);
      notifyCrossTabChange();
    } else if (data.type === 'gpu_ping') {
      if (engine && loadedModelId) {
        crossTabChannel.postMessage({
          type: 'gpu_pong',
          tabId: TAB_ID,
          modelId: loadedModelId,
          presetKey: status.presetKey,
          vramMB: getActiveVramMB(),
        });
      }
    } else if (data.type === 'gpu_pong' || data.type === 'gpu_state_sync') {
      if (data.modelId && data.vramMB !== undefined) {
        otherTabModels.set(tabId, {
          presetKey: data.presetKey,
          modelId: data.modelId,
          vramMB: data.vramMB || 0,
          updatedAt: Date.now(),
        });
        notifyCrossTabChange();
      }
    } else if (data.type === 'gpu_request_offload') {
      if (engine) {
        unloadQwenModel().catch(() => {});
      }
    }
  };

  // Ping active tabs on start
  try {
    crossTabChannel.postMessage({ type: 'gpu_ping', tabId: TAB_ID });
  } catch {
    // ignore
  }
}

function notifyCrossTabChange() {
  const models = getOtherTabGpuModels();
  for (const fn of crossTabListeners) {
    try { fn(models); } catch { /* ignore */ }
  }
}

function getActiveVramMB() {
  if (!engine || !status.presetKey) return 0;
  const preset = QWEN_PRESETS[status.presetKey];
  return preset ? preset.vramMB : 1630;
}

function getOtherTabGpuModels() {
  const now = Date.now();
  // prune stales older than 45 seconds
  for (const [tabId, info] of otherTabModels.entries()) {
    if (now - info.updatedAt > 45000) {
      otherTabModels.delete(tabId);
    }
  }
  return Array.from(otherTabModels.values());
}

function requestCrossTabGpuOffload() {
  if (crossTabChannel) {
    try {
      crossTabChannel.postMessage({ type: 'gpu_request_offload', tabId: TAB_ID });
    } catch {
      // ignore
    }
  }
}

async function pingOtherTabGpuModels(waitMs = 120) {
  if (!crossTabChannel) return getOtherTabGpuModels();
  try {
    crossTabChannel.postMessage({ type: 'gpu_ping', tabId: TAB_ID });
  } catch {
    return getOtherTabGpuModels();
  }
  if (waitMs > 0) {
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return getOtherTabGpuModels();
}

function onCrossTabGpuChange(fn) {
  crossTabListeners.add(fn);
  return () => crossTabListeners.delete(fn);
}

// Offline Cache Detection & Pre-Download
async function checkQwenModelCached(presetKey = getSelectedQwenPresetKey()) {
  const preset = QWEN_PRESETS[presetKey] || QWEN_PRESETS.medium;
  const modelIdF16 = preset.idF16;
  const modelIdF32 = preset.idF32;

  let cached = false;
  let foundModelId = null;

  try {
    if (typeof caches !== 'undefined') {
      const cacheNames = await caches.keys();
      for (const name of cacheNames) {
        if (/webllm/i.test(name)) {
          const cache = await caches.open(name);
          const requests = await cache.keys();
          for (const req of requests) {
            const url = req.url || '';
            if (url.includes(modelIdF16) || url.includes(modelIdF32)) {
              cached = true;
              foundModelId = url.includes(modelIdF16) ? modelIdF16 : modelIdF32;
              break;
            }
          }
        }
        if (cached) break;
      }
    }
  } catch {
    // ignore
  }

  // Check webllmModule hasModelInCache if available
  if (!cached) {
    try {
      const webllm = await loadWebLlmModule();
      if (typeof webllm?.hasModelInCache === 'function') {
        if (await webllm.hasModelInCache(modelIdF16)) {
          cached = true;
          foundModelId = modelIdF16;
        } else if (await webllm.hasModelInCache(modelIdF32)) {
          cached = true;
          foundModelId = modelIdF32;
        }
      }
    } catch {
      // ignore
    }
  }

  return { cached, modelId: foundModelId || (cached ? modelIdF16 : null) };
}

async function preDownloadQwenModel(presetKey = getSelectedQwenPresetKey(), { keepLoaded = false, onProgress } = {}) {
  try {
    await loadQwenModel(presetKey, onProgress);
    if (!keepLoaded) {
      await unloadQwenModel();
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

let status = { state: 'idle', progress: 0, text: '', modelId: null, presetKey: null, error: '' };
const statusListeners = new Set();

function setStatus(patch) {
  status = { ...status, ...patch };
  for (const fn of statusListeners) {
    try { fn({ ...status }); } catch { /* ignore */ }
  }
  // Broadcast state if engine is active
  if (crossTabChannel && engine && status.state === 'ready') {
    try {
      crossTabChannel.postMessage({
        type: 'gpu_loaded',
        tabId: TAB_ID,
        modelId: loadedModelId,
        presetKey: status.presetKey,
        vramMB: getActiveVramMB(),
      });
    } catch {
      // ignore
    }
  }
}
function getQwenStatus() { return { ...status, vramMB: getActiveVramMB() }; }
function onQwenStatusChange(fn) { statusListeners.add(fn); return () => statusListeners.delete(fn); }

function makeError(message, flags = {}) {
  const e = new Error(message);
  e.isLocalEndpointError = true;
  Object.assign(e, flags);
  return e;
}
function cancelledError() { return makeError('Cancelled.', { isCancelled: true }); }

function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(cancelledError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(cancelledError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (res) => { signal.removeEventListener('abort', onAbort); resolve(res); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); }
    );
  });
}

let engine = null;
let worker = null;
let loadedModelId = null;
let loadingModelId = null;
let loadPromise = null;
let loadToken = 0;
let currentController = new AbortController();

function terminateWorker() {
  try { worker?.terminate?.(); } catch { /* ignore */ }
  worker = null;
  engine = null;
  loadedModelId = null;
  if (crossTabChannel) {
    try {
      crossTabChannel.postMessage({ type: 'gpu_unloaded', tabId: TAB_ID });
    } catch {
      // ignore
    }
  }
}

async function initEngineWithFallback(webllm, preset, preferF16, report, myToken) {
  const candidates = preferF16 ? [preset.idF16, preset.idF32] : [preset.idF32];
  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    if (myToken !== loadToken) throw cancelledError();
    const candidateId = candidates[i];
    const localWorker = new Worker(QWEN_WORKER_URL, { type: 'module' });
    try {
      const eng = await webllm.CreateWebWorkerMLCEngine(localWorker, candidateId, {
        initProgressCallback: (p) => {
          if (myToken === loadToken) report(typeof p?.progress === 'number' ? p.progress : 0, p?.text);
        },
      });
      if (myToken !== loadToken) {
        try { await eng?.unload?.(); } catch { /* ignore */ }
        try { localWorker.terminate(); } catch { /* ignore */ }
        throw cancelledError();
      }
      return { eng, modelId: candidateId, localWorker };
    } catch (err) {
      lastErr = err;
      try { localWorker.terminate(); } catch { /* ignore */ }
      if (i === 0 && candidates.length > 1 && myToken === loadToken) {
        report(0, 'f16 init failed — retrying with f32 fallback…');
      }
    }
  }
  throw lastErr;
}

async function loadQwenModel(presetKey = getSelectedQwenPresetKey(), onProgress, { signal } = {}) {
  const caps = await detectQwenCapabilities();
  if (!caps.webgpu) throw makeError(caps.reason);
  const preset = QWEN_PRESETS[presetKey] || QWEN_PRESETS.medium;
  const modelId = await getQwenModelIdForSelection(preset.key);

  if (engine && (loadedModelId === modelId || loadedModelId === preset.idF32)) {
    if (status.state !== 'generating') setStatus({ state: 'ready', progress: 1, modelId: loadedModelId, presetKey: preset.key, error: '' });
    return;
  }
  if (loadPromise && loadingModelId === modelId) return raceAbort(loadPromise, signal || currentController.signal);

  // Safely tear down any previous engine or in-flight load before starting the new model
  const myToken = ++loadToken;
  if (loadPromise || engine) {
    const prevCtl = currentController;
    currentController = new AbortController();
    try { prevCtl.abort(); } catch { /* ignore */ }
    const prevEngine = engine;
    try { if (prevEngine?.interruptGenerate) prevEngine.interruptGenerate(); } catch { /* ignore */ }
    try { if (prevEngine?.unload) await prevEngine.unload(); } catch { /* ignore */ }
    terminateWorker();
    loadPromise = null;
    loadingModelId = null;
    // Allow Chromium WebGPU to reclaim VRAM buffers before spawning the new worker
    await new Promise((r) => setTimeout(r, 150));
    if (myToken !== loadToken) throw cancelledError();
  }

  const report = (progress, text) => {
    setStatus({ state: 'loading', progress, text: text || '', modelId, presetKey: preset.key, error: '' });
    if (onProgress) { try { onProgress({ progress, text }); } catch { /* ignore */ } }
  };

  loadingModelId = modelId;
  report(0, `Starting Qwen ${preset.params}…`);
  const myLoad = (async () => {
    const webllm = await loadWebLlmModule();
    if (myToken !== loadToken) throw cancelledError();
    const { eng, modelId: activeId, localWorker } = await initEngineWithFallback(webllm, preset, caps.shaderF16, report, myToken);
    if (myToken !== loadToken) {
      try { await eng?.unload?.(); } catch { /* ignore */ }
      try { localWorker.terminate(); } catch { /* ignore */ }
      throw cancelledError();
    }
    worker = localWorker;
    engine = eng;
    loadedModelId = activeId;
    setStatus({ state: 'ready', progress: 1, text: `Qwen ${preset.params} ready on GPU`, modelId: activeId, presetKey: preset.key, error: '' });
  })();

  loadPromise = myLoad;
  myLoad.then(
    () => { if (loadPromise === myLoad) { loadPromise = null; loadingModelId = null; } },
    (err) => {
      if (loadPromise !== myLoad) return;
      loadPromise = null;
      loadingModelId = null;
      if (myToken === loadToken) {
        terminateWorker();
        if (!err?.isCancelled) {
          setStatus({ state: 'error', error: err?.message || String(err), progress: 0 });
        }
      }
    }
  );

  return raceAbort(loadPromise, signal || currentController.signal);
}

async function unloadQwenModel() {
  ++loadToken;
  const prevCtl = currentController;
  currentController = new AbortController();
  try { prevCtl.abort(); } catch { /* ignore */ }

  const prevEngine = engine;
  loadPromise = null;
  loadingModelId = null;

  try {
    if (prevEngine?.interruptGenerate) prevEngine.interruptGenerate();
  } catch { /* ignore */ }

  try {
    if (prevEngine?.unload) await prevEngine.unload();
  } catch { /* ignore */ }

  terminateWorker();
  setStatus({ state: 'idle', progress: 0, text: '', modelId: null, presetKey: null, error: '' });
}

function cancelQwen() {
  const ctl = currentController;
  currentController = new AbortController();
  try { ctl.abort(); } catch { /* ignore */ }
  loadToken++;
  loadPromise = null;
  loadingModelId = null;
  if (status.state === 'loading' || status.state === 'generating') {
    terminateWorker();
    setStatus({ state: 'idle', progress: 0, text: 'Cancelled.', error: '' });
  }
}

function queueTask() {
  let queue = Promise.resolve();
  return (taskFn, signal) => {
    const next = queue.then(async () => {
      if (signal?.aborted) throw cancelledError();
      return taskFn();
    });
    queue = next.catch(() => {});
    return raceAbort(next, signal);
  };
}
const enqueue = queueTask();

function stripThinking(text) {
  if (!text) return '';
  const cleaned = String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return cleaned || String(text).trim();
}

async function qwenGenerate({ systemPrompt, userPrompt, temperature = 0.3, maxTokens = 2048, json = false, jsonSchema = null, signal } = {}) {
  const callerSignal = signal || null;
  const ctlSignal = currentController.signal;
  const combined = new AbortController();
  const forward = () => combined.abort();
  if (callerSignal) {
    if (callerSignal.aborted) forward();
    else callerSignal.addEventListener('abort', forward, { once: true });
  }
  if (ctlSignal.aborted) forward();
  else ctlSignal.addEventListener('abort', forward, { once: true });
  const sig = combined.signal;

  const task = async () => {
    if (sig.aborted) throw cancelledError();
    await loadQwenModel(getSelectedQwenPresetKey(), undefined, { signal: sig });
    if (sig.aborted) throw cancelledError();
    if (!engine) throw makeError('The in-browser Qwen model is not loaded.');
    setStatus({ state: 'generating', text: 'Generating on GPU…' });
    try {
      const req = {
        messages: [
          { role: 'system', content: String(systemPrompt || '') },
          { role: 'user', content: String(userPrompt || '') },
        ],
        temperature,
        max_tokens: maxTokens,
        stream: false,
      };
      if (jsonSchema) {
        req.response_format = {
          type: 'json_object',
          schema: typeof jsonSchema === 'string' ? jsonSchema : JSON.stringify(jsonSchema),
        };
      } else if (json) {
        req.response_format = { type: 'json_object' };
      }
      let resp;
      try {
        resp = await engine.chat.completions.create(req);
      } catch (err) {
        if (sig.aborted) throw cancelledError();
        if ((json || jsonSchema) && /response_format|json_object|schema|grammar/i.test(String(err?.message || ''))) {
          if (req.response_format?.schema) {
            req.response_format = { type: 'json_object' };
            try {
              resp = await engine.chat.completions.create(req);
            } catch {
              delete req.response_format;
              resp = await engine.chat.completions.create(req);
            }
          } else {
            delete req.response_format;
            resp = await engine.chat.completions.create(req);
          }
        } else {
          throw err;
        }
      }
      if (sig.aborted) throw cancelledError();
      return stripThinking(resp?.choices?.[0]?.message?.content);
    } catch (err) {
      if (err?.isCancelled) throw err;
      throw err?.isLocalEndpointError ? err : makeError(`Qwen GPU error: ${err?.message || err}`);
    } finally {
      if (status.state === 'generating') setStatus({ state: engine ? 'ready' : 'idle', text: engine ? 'Ready' : '' });
    }
  };

  try {
    return await enqueue(task, sig);
  } finally {
    if (callerSignal) callerSignal.removeEventListener('abort', forward);
    ctlSignal.removeEventListener('abort', forward);
  }
}

const CHARS_PER_TOKEN = 2.8;
const OUTPUT_RESERVE_TOKENS = 1100;
const OVERHEAD_TOKENS = 250;
const MIN_PAGE_BUDGET_CHARS = 700;
const PAGE_COST_OVERHEAD_CHARS = 60;

function computePageBudgetChars(systemPrompt, contextTokens = 4096, extraChars = 0) {
  const usedChars = String(systemPrompt || '').length + extraChars;
  const availTokens = contextTokens - OUTPUT_RESERVE_TOKENS - OVERHEAD_TOKENS - Math.ceil(usedChars / CHARS_PER_TOKEN);
  return Math.max(MIN_PAGE_BUDGET_CHARS, Math.floor(availTokens * CHARS_PER_TOKEN));
}

function planPageChunks(pages, budgetChars) {
  const chunks = [];
  let cur = [];
  let curCost = 0;
  for (const page of pages || []) {
    let text = String(page.extracted_text || page.text || '');
    const maxText = Math.max(200, budgetChars - PAGE_COST_OVERHEAD_CHARS);
    if (text.length > maxText) text = text.slice(0, maxText);
    const item = { page_no: Number(page.page_no || page.pageNumber || 1), text };
    const cost = text.length + PAGE_COST_OVERHEAD_CHARS;
    if (cur.length && curCost + cost > budgetChars) {
      chunks.push(cur);
      cur = [];
      curCost = 0;
    }
    cur.push(item);
    curCost += cost;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

export {
  QWEN_PRESETS,
  PRESET_ORDER,
  formatPresetLabel,
  getSelectedQwenPresetKey,
  setSelectedQwenPresetKey,
  detectQwenCapabilities,
  loadQwenModel,
  qwenGenerate,
  unloadQwenModel,
  cancelQwen,
  getQwenStatus,
  onQwenStatusChange,
  computePageBudgetChars,
  planPageChunks,
  getOtherTabGpuModels,
  pingOtherTabGpuModels,
  requestCrossTabGpuOffload,
  onCrossTabGpuChange,
  checkQwenModelCached,
  preDownloadQwenModel,
};
