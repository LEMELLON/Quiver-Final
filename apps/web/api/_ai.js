// Mirrors packages/ai-aqg BASE_URLS (api/ is plain JS deployed without the TS workspace).
const BASE_URLS = {
  'nvidia-nim': 'https://integrate.api.nvidia.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  deepseek: 'https://api.deepseek.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openai: 'https://api.openai.com/v1',
};

// A BYOK key must go to the provider the user explicitly selected, never the server's AI_BASE_URL
// (and the provider is never guessed from the key prefix).
export function resolveAi(env, { byokKey = '', provider = '', model = '' } = {}) {
  const serverModel = env.AI_DEFAULT_MODEL || 'openrouter/free';
  if (provider && !Object.hasOwn(BASE_URLS, provider)) throw new Error('Unknown AI provider');
  if (byokKey) {
    const baseUrl = Object.hasOwn(BASE_URLS, provider) ? BASE_URLS[provider] : null;
    if (!baseUrl) throw new Error('Select an AI provider to use a BYOK key');
    const modelId = String(model || (provider === 'deepseek' ? 'deepseek-chat' : '') || serverModel).trim();
    return { baseUrl, apiKey: byokKey, modelId, provider };
  }
  return {
    baseUrl: (env.AI_BASE_URL || BASE_URLS.openrouter).replace(/\/+$/, ''),
    apiKey: env.AI_API_KEY || '',
    modelId: String(serverModel).trim(), // request model only applies with BYOK
    provider: env.AI_PROVIDER_DEFAULT || 'openrouter',
  };
}

export const providerErrorMessage = (ai, status, json) =>
  `AI provider ${new URL(ai.baseUrl).host} error: ${json?.error?.message || status}`;
