// Direct browser-only AI provider routing (zero server relay).
// Supports: 'qwen-browser' (WebGPU), 'gemini', 'openai', 'openai-compatible' (Ollama/LM Studio/local).

import {
  QWEN_PRESETS,
  getSelectedQwenPresetKey,
  qwenGenerate,
} from '../qwen-local.js';
import { safeParseAIJson } from './prompt-builders.js';
import { getGpuOffloadPolicy, getOllamaKeepAliveForPolicy, offloadOllamaModel } from './gpu-monitor.js';

let idleOffloadTimer = null;
function scheduleIdleOffload(provider, model, baseUrl) {
  if (idleOffloadTimer) {
    clearTimeout(idleOffloadTimer);
    idleOffloadTimer = null;
  }
  if (provider !== 'openai-compatible' || !model) return;
  if (getGpuOffloadPolicy() !== 'idle-90s') return;
  idleOffloadTimer = setTimeout(() => {
    idleOffloadTimer = null;
    if (getGpuOffloadPolicy() === 'idle-90s') {
      offloadOllamaModel(model, baseUrl).catch(() => {});
    }
  }, 90000);
}

export const LS_AI_PROVIDER = 'quiver.aiProvider';
export const LS_AI_MODEL = 'quiver.byokModel';
export const LS_AI_KEY = 'quiver.byokKey';
export const LS_AI_BASE_URL = 'quiver.byokBaseUrl';

export const PROVIDERS = ['qwen-browser', 'gemini', 'openai', 'openai-compatible'];

export const DEFAULT_MODELS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

const OPENAI_BASE_URL = 'https://api.openai.com/v1';

const modelListCache = new Map();

export function clearModelListCache() {
  modelListCache.clear();
}

function makeAbortError() {
  const err = new Error('Scan cancelled.');
  err.name = 'AbortError';
  err.isCancelled = true;
  return err;
}

export function normalizeAbortError(err, signal) {
  if (signal?.aborted || err?.name === 'AbortError' || err?.isCancelled) {
    if (err && typeof err === 'object') {
      err.isCancelled = true;
      return err;
    }
    return makeAbortError();
  }
  return err;
}

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(makeAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function lsGet(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

export function normalizeOpenAiBaseUrl(raw) {
  let url = String(raw || '').trim();
  if (!url) return OPENAI_BASE_URL;
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  url = url.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  try {
    const u = new URL(url);
    if (u.pathname === '' || u.pathname === '/') url = u.origin + '/v1';
  } catch {
    /* leave as typed; fetch will report it */
  }
  return url.replace(/\/+$/, '');
}

export function getActiveProvider() {
  const stored = lsGet(LS_AI_PROVIDER);
  return PROVIDERS.includes(stored) ? stored : 'qwen-browser';
}

export function getActiveApiKey() {
  return lsGet(LS_AI_KEY).trim();
}

export function getActiveBaseUrl() {
  return lsGet(LS_AI_BASE_URL).trim();
}

export function getActiveModel(provider = getActiveProvider()) {
  if (provider === 'qwen-browser') return getSelectedQwenPresetKey();
  const stored = lsGet(LS_AI_MODEL).trim();
  if (stored) return stored;
  return DEFAULT_MODELS[provider] || '';
}

export function providerNeedsThrottle(provider) {
  return provider === 'qwen-browser';
}

export function isLocalSmallQwenModel(provider, model) {
  if (provider === 'qwen-browser') return true;
  if (provider === 'openai-compatible') {
    return /qwen/i.test(String(model || ''));
  }
  return false;
}

export function providerNeedsKey(provider) {
  return provider === 'gemini' || provider === 'openai';
}

export function ensureProviderReady(missingKeyMessage, { purpose = 'generate' } = {}) {
  const provider = getActiveProvider();
  const apiKey = getActiveApiKey();
  if (providerNeedsKey(provider) && !apiKey) {
    throw new Error(missingKeyMessage || 'Enter your Gemini or OpenAI API key in AI Settings first.');
  }
  if (provider === 'qwen-browser') {
    const presetKey = getSelectedQwenPresetKey();
    if (QWEN_PRESETS[presetKey]?.generationBlocked && purpose === 'generate') {
      throw new Error('0.5B (Small) is too small for quiz generation. Switch to 1.5B (Medium) or higher in AI Settings.');
    }
  }
  if (provider === 'openai-compatible') {
    if (!getActiveBaseUrl()) {
      throw new Error('Enter the endpoint URL (for example http://localhost:11434/v1) in AI Settings first.');
    }
    if (!getActiveModel(provider)) {
      throw new Error('Enter the model name your endpoint serves (for example qwen2.5:3b) in AI Settings first.');
    }
  }
  return { provider, apiKey, model: getActiveModel(provider) };
}

export function isProviderConfigured() {
  try {
    ensureProviderReady();
    return true;
  } catch {
    return false;
  }
}

export function isGeminiRateLimitError(err) {
  if (!err) return false;
  if (err.status === 429 || err.code === 429) return true;
  const msg = String(err.message || err);
  return /\b429\b/.test(msg) || /RESOURCE_EXHAUSTED/i.test(msg) || /quota exceeded/i.test(msg);
}

export function isGeminiModelNotFoundError(err) {
  if (!err) return false;
  if (err.status === 404 || err.code === 404) return true;
  const msg = String(err.message || err);
  if (!/\b404\b/.test(msg) && !/\bNOT_FOUND\b/i.test(msg)) return false;
  return /no longer available|is not found|was not found|not supported for/i.test(msg);
}

export function parseSuggestedRetryDelayMs(err) {
  const msg = String((err && err.message) || err || '');
  let m = msg.match(/retry in\s+([\d.]+)\s*s/i);
  if (m) return Math.ceil(parseFloat(m[1]) * 1000);
  m = msg.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
  if (m) return Math.ceil(parseFloat(m[1]) * 1000);
  return null;
}

async function callGeminiOnce(apiKey, model, systemPrompt, userPrompt, json = true, signal, onTiming) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const generationConfig = { temperature: 0.4 };
  if (json) generationConfig.responseMimeType = 'application/json';

  const start = Date.now();
  onTiming?.({ phase: 'connecting', connectMs: 0, totalMs: 0 });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { role: 'system', parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig,
    }),
    signal,
  });
  const connectMs = Math.round(Date.now() - start);
  onTiming?.({ phase: 'connected', connectMs, totalMs: connectMs });

  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.json())?.error?.message || '';
    } catch {
      /* ignore */
    }
    const err = new Error(`Gemini API error (${response.status})${detail ? ': ' + detail : ''}`);
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text.trim()) throw new Error('Gemini returned an empty response.');
  onTiming?.({ phase: 'done', connectMs, totalMs: Math.round(Date.now() - start) });
  return text;
}

export async function callGeminiDirectWithRetry(
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  { json = true, maxRetries = 4, initialDelayMs = 4000, signal, onStatus, onTiming } = {},
) {
  if (signal?.aborted) throw makeAbortError();
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await callGeminiOnce(apiKey, model, systemPrompt, userPrompt, json, signal, onTiming);
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError' || err?.isCancelled) {
        throw normalizeAbortError(err, signal);
      }
      lastErr = err;
      if (isGeminiModelNotFoundError(err)) {
        err.isModelNotFound = true;
        throw new Error(`The selected Gemini model ("${model}") is not available. Choose another model in AI Settings.`);
      }
      if (!isGeminiRateLimitError(err) || attempt === maxRetries) throw err;

      const suggestedDelay = parseSuggestedRetryDelayMs(err);
      const delay = suggestedDelay != null
        ? suggestedDelay
        : initialDelayMs * Math.pow(2, attempt) + Math.random() * 1000;

      if (onStatus) {
        onStatus(`Gemini rate limit hit — retrying in ${Math.ceil(delay / 1000)}s (attempt ${attempt + 1}/${maxRetries})…`);
      }
      await sleep(delay, signal);
    }
  }
  throw lastErr;
}

export async function callOpenAiDirect(apiKey, model, systemPrompt, userPrompt, useJsonMode = true, options = {}) {
  const isCustom = !!(options && options.baseUrl);
  const baseUrl = isCustom ? normalizeOpenAiBaseUrl(options.baseUrl) : OPENAI_BASE_URL;

  let effectiveUserPrompt = userPrompt;
  const isLocalOllama = isCustom && /127\.0\.0\.1:11434|localhost:11434/i.test(baseUrl);
  const isQwen3 = isCustom && /qwen3/i.test(model);

  if (isQwen3 && useJsonMode) {
    effectiveUserPrompt = `/no_think\n` + effectiveUserPrompt;
  }

  const temperature = options?.temperature ?? (isQwen3 ? 0.3 : 0.4);
  const keepAlive = isLocalOllama ? getOllamaKeepAliveForPolicy(getGpuOffloadPolicy()) : null;

  if (options?.signal?.aborted) throw makeAbortError();

  const onTiming = options?.onTiming;
  const start = Date.now();
  onTiming?.({ phase: 'connecting', connectMs: 0, totalMs: 0 });

  // Ollama native /api/chat guarantees `think: false` + `format: "json"` work cleanly on Qwen3 models
  if (isLocalOllama && isQwen3) {
    const origin = baseUrl.replace(/\/v1\/?$/i, '');
    const nativeBody = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      stream: false,
      think: false,
      options: { temperature, num_predict: 900 },
    };
    if (useJsonMode) nativeBody.format = 'json';
    if (keepAlive != null) nativeBody.keep_alive = keepAlive;

    let nativeRes = null;
    try {
      nativeRes = await fetch(`${origin}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nativeBody),
        signal: options?.signal,
      });
    } catch (err) {
      if (options?.signal?.aborted || err?.name === 'AbortError' || err?.isCancelled) {
        throw normalizeAbortError(err, options?.signal);
      }
      const apiErr = new Error(`Could not reach the endpoint at ${baseUrl}. Check that the server is running and allows CORS.`);
      apiErr.isLocalEndpointError = true;
      throw apiErr;
    }

    if (nativeRes && nativeRes.ok) {
      const connectMs = Math.round(Date.now() - start);
      const nativeData = await nativeRes.json();
      let nativeText = String(nativeData?.message?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, '')
        .replace(/<think>[\s\S]*$/gi, '')
        .trim();
      if (nativeText) {
        onTiming?.({ phase: 'done', connectMs, totalMs: Math.round(Date.now() - start) });
        return nativeText;
      }
    }
  }

  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: effectiveUserPrompt },
    ],
    temperature,
  };
  if (isCustom) body.max_tokens = 1500;
  if (useJsonMode) body.response_format = { type: 'json_object' };

  if (isQwen3) {
    body.think = false;
  }

  if (keepAlive != null) {
    body.keep_alive = keepAlive;
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let res;
  try {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: options?.signal,
    });
  } catch (err) {
    if (options?.signal?.aborted || err?.name === 'AbortError' || err?.isCancelled) {
      throw normalizeAbortError(err, options?.signal);
    }
    if (!isCustom) throw new Error('Network error reaching OpenAI API. Check your connection.');
    const apiErr = new Error(`Could not reach the endpoint at ${baseUrl}. Check that the server is running and allows CORS.`);
    apiErr.isLocalEndpointError = true;
    throw apiErr;
  }

  if (!res.ok && isQwen3 && body.think === false) {
    delete body.think;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: options?.signal,
      });
    } catch {
      /* fall through to error handling */
    }
  }

  if (!res.ok && isLocalOllama && body.keep_alive !== undefined) {
    delete body.keep_alive;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: options?.signal,
      });
    } catch {
      /* fall through */
    }
  }
  const connectMs = Math.round(Date.now() - start);
  onTiming?.({ phase: 'connected', connectMs, totalMs: connectMs });

  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json())?.error?.message || '';
    } catch {
      /* ignore */
    }

    if (isCustom) {
      if (useJsonMode && res.status === 400 && /response_format/i.test(detail)) {
        return callOpenAiDirect(apiKey, model, systemPrompt, userPrompt, false, options);
      }
      if (res.status === 404 || /model[^.]*\b(not found|not loaded|does not exist)\b/i.test(detail)) {
        const missing = new Error(`Endpoint does not have model "${model}" available${detail ? ' (' + detail + ')' : ''}.`);
        missing.status = res.status;
        missing.isLocalEndpointError = true;
        missing.isModelNotLoaded = true;
        throw missing;
      }
      const endpointErr = new Error(`Endpoint error (${res.status})${detail ? ': ' + detail : '. Check URL and model.'}`);
      endpointErr.status = res.status;
      throw endpointErr;
    }

    const apiErr = new Error(`OpenAI API error (${res.status})${detail ? ': ' + detail : '. Check your API key and model.'}`);
    apiErr.status = res.status;
    throw apiErr;
  }

  const data = await res.json();
  let text = data?.choices?.[0]?.message?.content || '';
  if (isCustom) {
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/gi, '').trim();
  }
  if (!text.trim()) throw new Error(isCustom ? 'The endpoint returned an empty response.' : 'OpenAI returned an empty response.');
  onTiming?.({ phase: 'done', connectMs, totalMs: Math.round(Date.now() - start) });
  return text;
}

export async function detectModelsDirect({ provider, apiKey, baseUrl, force = false } = {}) {
  const activeProvider = provider || getActiveProvider();
  const key = (apiKey ?? getActiveApiKey()).trim();
  const cacheKey = `${activeProvider}|${activeProvider === 'openai-compatible' ? normalizeOpenAiBaseUrl(baseUrl || getActiveBaseUrl()) : ''}|${key}`;

  if (!force && modelListCache.has(cacheKey)) {
    return modelListCache.get(cacheKey);
  }

  if (activeProvider === 'gemini') {
    if (!key) throw new Error('Enter a Gemini API key first.');
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
    const res = await fetch(url);
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
      throw new Error(`Gemini error (${res.status})${detail ? ': ' + detail : ''}`);
    }
    const data = await res.json();
    const result = (data.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
    modelListCache.set(cacheKey, result);
    return result;
  }

  if (activeProvider === 'openai' || activeProvider === 'openai-compatible') {
    const resolvedBase = activeProvider === 'openai-compatible'
      ? normalizeOpenAiBaseUrl(baseUrl || getActiveBaseUrl())
      : OPENAI_BASE_URL;
    if (activeProvider === 'openai' && !key) throw new Error('Enter an OpenAI API key first.');
    const headers = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    const res = await fetch(`${resolvedBase}/models`, { headers });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
      throw new Error(`Model list failed (${res.status})${detail ? ': ' + detail : ''}`);
    }
    const data = await res.json();
    const list = (data.data || []).map((m) => m.id).filter(Boolean);
    const result = activeProvider === 'openai'
      ? list.filter((id) => /^(gpt-|o[134]|chatgpt)/i.test(id)).sort()
      : list.sort();
    modelListCache.set(cacheKey, result);
    return result;
  }

  return [];
}

export async function callAi(systemPrompt, userPrompt, options = {}) {
  const { json = true, missingKeyMessage, signal, onStatus, onTiming, purpose = 'generate', jsonSchema = null } = options;
  const { provider, apiKey, model } = ensureProviderReady(missingKeyMessage, { purpose });
  if (signal?.aborted) throw makeAbortError();

  if (provider === 'gemini') {
    return callGeminiDirectWithRetry(apiKey, model, systemPrompt, userPrompt, { json, signal, onStatus, onTiming });
  }
  if (provider === 'openai') {
    return callOpenAiDirect(apiKey, model, systemPrompt, userPrompt, json, { signal, onTiming });
  }
  if (provider === 'openai-compatible') {
    const baseUrl = getActiveBaseUrl();
    try {
      return await callOpenAiDirect(apiKey, model, systemPrompt, userPrompt, json, { baseUrl, signal, onTiming, temperature: options.temperature });
    } finally {
      scheduleIdleOffload(provider, model, baseUrl);
    }
  }
  if (provider === 'qwen-browser') {
    const maxTokens = 2048;
    const start = Date.now();
    onTiming?.({ phase: 'connecting', connectMs: 0, totalMs: 0 });
    const first = await qwenGenerate({
      systemPrompt,
      userPrompt,
      json,
      maxTokens,
      temperature: options.temperature ?? 0.3,
      signal,
      jsonSchema,
    });
    if (!json) {
      onTiming?.({ phase: 'done', connectMs: 0, totalMs: Math.round(Date.now() - start) });
      return first;
    }
    try {
      if (safeParseAIJson(first)) {
        onTiming?.({ phase: 'done', connectMs: 0, totalMs: Math.round(Date.now() - start) });
        return first;
      }
    } catch {
      /* retry at lower temperature */
    }
    if (signal?.aborted) throw makeAbortError();
    const second = await qwenGenerate({
      systemPrompt,
      userPrompt,
      json,
      maxTokens,
      temperature: 0.1,
      signal,
      jsonSchema,
    });
    onTiming?.({ phase: 'done', connectMs: 0, totalMs: Math.round(Date.now() - start) });
    return second;
  }
  throw new Error(`Unknown AI provider "${provider}".`);
}
