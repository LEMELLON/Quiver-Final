// Mirrors packages/ai-aqg BASE_URLS (api/ is plain JS deployed without the TS workspace).
export const BASE_URLS = {
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  deepseek: 'https://api.deepseek.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openai: 'https://api.openai.com/v1',
};

export const DEFAULT_MODELS = {
  'nvidia-nim': 'deepseek-ai/deepseek-v3.2',
  openrouter: 'openrouter/free',
  deepseek: 'deepseek-chat',
  gemini: 'gemini-2.0-flash',
  openai: 'gpt-4o-mini',
};

function normalizeBaseUrl(raw) {
  return String(raw || '')
    .trim()
    .replace(/^http:\/\/openrouter\.ai/i, 'https://openrouter.ai')
    .replace(/^https:\/\/www\.openrouter\.ai/i, 'https://openrouter.ai')
    .replace(/\/chat\/completions\/?$/i, '')
    .replace(/\/+$/, '');
}

// A BYOK key must go to the provider the user explicitly selected, never the server's AI_BASE_URL
// (and the provider is never guessed from the key prefix).
export function resolveAi(env, { byokKey = '', provider = '', model = '' } = {}) {
  const serverModel = String(env.AI_DEFAULT_MODEL || 'openrouter/free').trim();
  if (provider && !Object.hasOwn(BASE_URLS, provider)) throw new Error('Unknown AI provider');
  if (byokKey) {
    const baseUrl = Object.hasOwn(BASE_URLS, provider) ? BASE_URLS[provider] : null;
    if (!baseUrl) throw new Error('Select an AI provider to use a BYOK key');
    const providerDefault = DEFAULT_MODELS[provider] || serverModel;
    const modelId = String(model || providerDefault).trim();
    return { baseUrl, apiKey: byokKey, modelId, provider };
  }
  return {
    baseUrl: normalizeBaseUrl(env.AI_BASE_URL || BASE_URLS.openrouter),
    apiKey: String(env.AI_API_KEY || '').trim(),
    modelId: serverModel, // request model only applies with BYOK
    provider: String(env.AI_PROVIDER_DEFAULT || 'openrouter').trim(),
  };
}

export const providerErrorMessage = (ai, status, json) =>
  `AI provider ${new URL(ai.baseUrl).host} error: ${json?.error?.message || status}`;
