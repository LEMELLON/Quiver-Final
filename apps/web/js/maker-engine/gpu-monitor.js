// GPU Monitor & Cross-Engine Status / Offload Coordinator for Quiver
// Guarded for Node/Vitest and browser environments.

export const GPU_OFFLOAD_POLICIES = {
  KEEP_WARM: 'keep-warm',
  IDLE_90S: 'idle-90s',
  AFTER_SCAN: 'after-scan',
};

export const LS_GPU_OFFLOAD_POLICY = 'quiver_gpu_offload_policy';

export function getGpuOffloadPolicy() {
  try {
    if (typeof localStorage === 'undefined') return GPU_OFFLOAD_POLICIES.IDLE_90S;
    const val = localStorage.getItem(LS_GPU_OFFLOAD_POLICY);
    if (val && Object.values(GPU_OFFLOAD_POLICIES).includes(val)) {
      return val;
    }
  } catch {
    // ignore
  }
  return GPU_OFFLOAD_POLICIES.IDLE_90S;
}

export function setGpuOffloadPolicy(policy) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (Object.values(GPU_OFFLOAD_POLICIES).includes(policy)) {
      localStorage.setItem(LS_GPU_OFFLOAD_POLICY, policy);
    }
  } catch {
    // ignore
  }
}

export function getOllamaKeepAliveForPolicy(policy) {
  switch (policy) {
    case GPU_OFFLOAD_POLICIES.KEEP_WARM:
      return '30m';
    case GPU_OFFLOAD_POLICIES.IDLE_90S:
      return '90s';
    case GPU_OFFLOAD_POLICIES.AFTER_SCAN:
      return '0';
    default:
      return '90s';
  }
}

function normalizeOllamaBaseUrl(baseUrl = 'http://localhost:11434') {
  let url = (baseUrl || 'http://localhost:11434').trim();
  if (url.endsWith('/')) url = url.slice(0, -1);
  if (url.endsWith('/v1')) url = url.slice(0, -3);
  if (url.endsWith('/')) url = url.slice(0, -1);
  return url;
}

export async function probeOllamaGpuStatus(baseUrl = 'http://localhost:11434', { fetchImpl = typeof fetch !== 'undefined' ? fetch : null, timeoutMs = 1500 } = {}) {
  const origin = normalizeOllamaBaseUrl(baseUrl);
  const emptyResult = { reachable: false, loaded: [], installed: [] };
  if (!fetchImpl) return emptyResult;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const [psRes, tagsRes] = await Promise.all([
      fetchImpl(`${origin}/api/ps`, { signal: controller?.signal }).catch(() => null),
      fetchImpl(`${origin}/api/tags`, { signal: controller?.signal }).catch(() => null),
    ]);

    if (timeoutId) clearTimeout(timeoutId);

    let loaded = [];
    if (psRes && psRes.ok) {
      const psData = await psRes.json().catch(() => null);
      const runningModels = psData?.models || psData || [];
      if (Array.isArray(runningModels)) {
        loaded = runningModels.map(m => ({
          name: m.name || m.model || 'unknown',
          sizeVramMB: Math.round((m.size_vram || 0) / (1024 * 1024)),
          sizeMB: Math.round((m.size || 0) / (1024 * 1024)),
          expiresAt: m.expires_at || null,
        }));
      }
    }

    let installed = [];
    let reachable = Boolean(psRes && psRes.ok);
    if (tagsRes && tagsRes.ok) {
      reachable = true;
      const tagsData = await tagsRes.json().catch(() => null);
      const tagModels = tagsData?.models || [];
      if (Array.isArray(tagModels)) {
        installed = tagModels.map(m => ({
          name: m.name || m.model || 'unknown',
          sizeMB: Math.round((m.size || 0) / (1024 * 1024)),
        }));
      }
    }

    return { reachable, loaded, installed };
  } catch {
    if (timeoutId) clearTimeout(timeoutId);
    return emptyResult;
  }
}

export async function offloadOllamaModel(modelName, baseUrl = 'http://localhost:11434', { fetchImpl = typeof fetch !== 'undefined' ? fetch : null, timeoutMs = 3000 } = {}) {
  const origin = normalizeOllamaBaseUrl(baseUrl);
  if (!fetchImpl || !modelName) return { ok: false };

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(`${origin}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelName, prompt: '', keep_alive: 0, stream: false }),
      signal: controller?.signal,
    });
    if (timeoutId) clearTimeout(timeoutId);
    return { ok: Boolean(res && res.ok) };
  } catch {
    if (timeoutId) clearTimeout(timeoutId);
    return { ok: false };
  }
}

export async function preloadOllamaModel(modelName, baseUrl = 'http://localhost:11434', { keepAlive = '30m', fetchImpl = typeof fetch !== 'undefined' ? fetch : null, timeoutMs = 30000 } = {}) {
  const origin = normalizeOllamaBaseUrl(baseUrl);
  if (!fetchImpl || !modelName) return { ok: false };

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(`${origin}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelName, prompt: '', keep_alive: keepAlive, stream: false }),
      signal: controller?.signal,
    });
    if (timeoutId) clearTimeout(timeoutId);
    return { ok: Boolean(res && res.ok) };
  } catch {
    if (timeoutId) clearTimeout(timeoutId);
    return { ok: false };
  }
}

function normalizeLmStudioBaseUrl(baseUrl = 'http://localhost:1234') {
  let url = (baseUrl || 'http://localhost:1234').trim();
  if (url.endsWith('/')) url = url.slice(0, -1);
  if (url.endsWith('/v1')) url = url.slice(0, -3);
  if (url.endsWith('/')) url = url.slice(0, -1);
  return url;
}

export async function probeLmStudioGpuStatus(baseUrl = 'http://localhost:1234', { fetchImpl = typeof fetch !== 'undefined' ? fetch : null, timeoutMs = 1500 } = {}) {
  const origin = normalizeLmStudioBaseUrl(baseUrl);
  const emptyResult = { reachable: false, loaded: [] };
  if (!fetchImpl) return emptyResult;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(`${origin}/api/v0/models`, { signal: controller?.signal }).catch(() => null);
    if (timeoutId) clearTimeout(timeoutId);

    if (!res || !res.ok) return { reachable: false, loaded: [] };

    const data = await res.json().catch(() => null);
    const models = data?.data || data?.models || [];
    const loaded = [];
    if (Array.isArray(models)) {
      for (const m of models) {
        if (m.state === 'loaded' || m.status === 'loaded' || m.type === 'loaded' || m.loaded) {
          loaded.push({
            name: m.id || m.name || 'unknown',
            sizeVramMB: Math.round((m.size_vram || m.vramBytes || 0) / (1024 * 1024)),
          });
        }
      }
    }

    return { reachable: true, loaded };
  } catch {
    if (timeoutId) clearTimeout(timeoutId);
    return emptyResult;
  }
}

export function summarizeGpuState({ webgpuStatus, otherTabModels = [], ollamaStatus, lmStudioStatus }) {
  let anyLoaded = false;
  let totalVramMB = 0;

  if (webgpuStatus && webgpuStatus.loaded) {
    anyLoaded = true;
    totalVramMB += (webgpuStatus.vramMB || 0);
  }

  if (Array.isArray(otherTabModels)) {
    for (const tab of otherTabModels) {
      if (tab && tab.vramMB) {
        anyLoaded = true;
        totalVramMB += tab.vramMB;
      }
    }
  }

  if (ollamaStatus && Array.isArray(ollamaStatus.loaded)) {
    for (const m of ollamaStatus.loaded) {
      anyLoaded = true;
      totalVramMB += (m.sizeVramMB || m.sizeMB || 0);
    }
  }

  if (lmStudioStatus && Array.isArray(lmStudioStatus.loaded)) {
    for (const m of lmStudioStatus.loaded) {
      anyLoaded = true;
      totalVramMB += (m.sizeVramMB || 0);
    }
  }

  let badgeText = 'GPU Idle';
  if (anyLoaded) {
    const gb = totalVramMB >= 1000 ? `${(totalVramMB / 1024).toFixed(1)}GB` : `${totalVramMB}MB`;
    badgeText = `GPU Active (${gb})`;
  }

  let detailText = 'No models loaded in WebGPU, other tabs, Ollama, or LM Studio.';
  const activeSources = [];
  if (webgpuStatus?.loaded) activeSources.push(`WebGPU (${webgpuStatus.presetKey || 'Qwen'})`);
  if (otherTabModels?.length > 0) activeSources.push(`${otherTabModels.length} other tab(s)`);
  if (ollamaStatus?.loaded?.length > 0) activeSources.push(`Ollama (${ollamaStatus.loaded.map(m => m.name).join(', ')})`);
  if (lmStudioStatus?.loaded?.length > 0) activeSources.push(`LM Studio (${lmStudioStatus.loaded.map(m => m.name).join(', ')})`);

  if (activeSources.length > 0) {
    detailText = `Active on: ${activeSources.join('; ')}. Total VRAM ~${totalVramMB}MB.`;
  }

  const hasInstalledOllama = Boolean(ollamaStatus?.installed && ollamaStatus.installed.length > 0);
  const hasWebGpuCached = Boolean(webgpuStatus?.cached || webgpuStatus?.loaded);
  const offlineReady = hasInstalledOllama || hasWebGpuCached;

  return {
    anyLoaded,
    totalVramMB,
    badgeText,
    detailText,
    offlineReady,
  };
}

function fmtVramTag(vramMB) {
  const n = Number(vramMB) || 0;
  if (n <= 0) return '';
  return n >= 1000 ? ` (${(n / 1024).toFixed(1)} GB)` : ` (${n} MB)`;
}

export function isChatCapableModelName(name) {
  const raw = String(name || '').trim();
  if (!raw) return false;
  return !/paddleocr|(^|[-_:/])ocr($|[-_:/])|embed|bge-|e5-|nomic-embed|mxbai-embed|snowflake-arctic-embed|whisper|rerank/i.test(raw);
}

export async function detectLoadedGpuModels({
  webgpuStatus = null,
  otherTabModels = [],
  ollamaBaseUrl = 'http://localhost:11434',
  lmStudioBaseUrl = 'http://localhost:1234',
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  timeoutMs = 1200,
} = {}) {
  const [ollamaStatus, lmStudioStatus] = await Promise.all([
    probeOllamaGpuStatus(ollamaBaseUrl, { fetchImpl, timeoutMs }),
    probeLmStudioGpuStatus(lmStudioBaseUrl, { fetchImpl, timeoutMs }),
  ]);

  const allLoaded = [];
  const seenIds = new Set();
  const pushItem = (item) => {
    if (!item || !item.id || seenIds.has(item.id)) return;
    seenIds.add(item.id);
    allLoaded.push(item);
  };

  if (webgpuStatus?.loaded) {
    const presetKey = webgpuStatus.presetKey || 'medium';
    const vramMB = Number(webgpuStatus.vramMB) || 0;
    const tag = webgpuStatus.params || presetKey;
    pushItem({
      id: `qwen-browser::${presetKey}`,
      engine: 'qwen-browser',
      provider: 'qwen-browser',
      baseUrl: '',
      model: presetKey,
      label: `Browser WebGPU · Qwen ${tag}${fmtVramTag(vramMB)}`,
      vramMB,
      isChatCapable: true,
      canUseDirectly: true,
    });
  }

  for (const tab of Array.isArray(otherTabModels) ? otherTabModels : []) {
    if (!tab) continue;
    const presetKey = tab.presetKey || tab.modelId || 'medium';
    const vramMB = Number(tab.vramMB) || 0;
    pushItem({
      id: `qwen-other-tab::${presetKey}`,
      engine: 'qwen-other-tab',
      provider: 'qwen-browser',
      baseUrl: '',
      model: presetKey,
      label: `Other Quiver Tab · Qwen ${presetKey}${fmtVramTag(vramMB)}`,
      vramMB,
      isChatCapable: true,
      canUseDirectly: false,
    });
  }

  const ollamaOpenAiUrl = `${normalizeOllamaBaseUrl(ollamaBaseUrl)}/v1`;
  for (const m of Array.isArray(ollamaStatus?.loaded) ? ollamaStatus.loaded : []) {
    if (!m?.name) continue;
    const vramMB = Number(m.sizeVramMB || m.sizeMB) || 0;
    pushItem({
      id: `ollama::${m.name}`,
      engine: 'ollama',
      provider: 'openai-compatible',
      baseUrl: ollamaOpenAiUrl,
      model: m.name,
      label: `Ollama · ${m.name}${fmtVramTag(vramMB)}`,
      vramMB,
      isChatCapable: isChatCapableModelName(m.name),
      canUseDirectly: true,
    });
  }

  const lmOpenAiUrl = `${normalizeLmStudioBaseUrl(lmStudioBaseUrl)}/v1`;
  for (const m of Array.isArray(lmStudioStatus?.loaded) ? lmStudioStatus.loaded : []) {
    if (!m?.name) continue;
    const vramMB = Number(m.sizeVramMB) || 0;
    pushItem({
      id: `lm-studio::${m.name}`,
      engine: 'lm-studio',
      provider: 'openai-compatible',
      baseUrl: lmOpenAiUrl,
      model: m.name,
      label: `LM Studio · ${m.name}${fmtVramTag(vramMB)}`,
      vramMB,
      isChatCapable: isChatCapableModelName(m.name),
      canUseDirectly: true,
    });
  }

  const usableChatModels = allLoaded.filter((m) => m.isChatCapable && m.canUseDirectly);
  const totalVramMB = allLoaded.reduce((sum, m) => sum + (Number(m.vramMB) || 0), 0);

  return {
    allLoaded,
    usableChatModels,
    totalVramMB,
    ollamaStatus,
    lmStudioStatus,
  };
}

export function findVramConflicts({ allLoaded = [], targetProvider, targetModel = '' } = {}) {
  if (targetProvider === 'gemini' || targetProvider === 'openai') return [];
  const normTarget = String(targetModel || '').trim().toLowerCase();

  if (targetProvider === 'qwen-browser') {
    return (allLoaded || []).filter((item) => item && item.engine !== 'qwen-browser');
  }

  if (targetProvider === 'openai-compatible') {
    return (allLoaded || []).filter((item) => {
      if (!item) return false;
      const isSameLocalModel = (item.engine === 'ollama' || item.engine === 'lm-studio')
        && normTarget
        && String(item.model || '').trim().toLowerCase() === normTarget;
      return !isSameLocalModel;
    });
  }

  return [];
}

export function pickDefaultLoadedGpuModel({
  usableChatModels = [],
  currentProvider = '',
  currentModel = '',
  hasSavedCloudKey = false,
} = {}) {
  const list = Array.isArray(usableChatModels) ? usableChatModels : [];
  if (!list.length) {
    return { shouldAutoSwitch: false, recommended: null };
  }

  const normModel = String(currentModel || '').trim().toLowerCase();
  const exactMatch = list.find(
    (m) => m.provider === currentProvider && String(m.model || '').trim().toLowerCase() === normModel,
  );
  const qwenMatch = list.find((m) => m.provider === 'qwen-browser' || /\b(qwen|qwq)|qwen/i.test(String(m.model || '')));
  const recommended = exactMatch || qwenMatch || list[0];

  if (hasSavedCloudKey) {
    return { shouldAutoSwitch: false, recommended };
  }
  return { shouldAutoSwitch: true, recommended };
}

export async function offloadAllDetectedOllamaModels(
  ollamaStatus,
  baseUrl = 'http://localhost:11434',
  opts = {},
) {
  const names = Array.from(new Set(
    (ollamaStatus?.loaded || []).map((m) => String(m?.name || '').trim()).filter(Boolean),
  ));
  const offloaded = [];
  const failed = [];
  for (const name of names) {
    const res = await offloadOllamaModel(name, baseUrl, opts);
    if (res?.ok) offloaded.push(name);
    else failed.push(name);
  }
  return { offloaded, failed };
}
