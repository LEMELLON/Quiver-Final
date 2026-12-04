// Optional fire-and-forget telemetry mirror from browser Quiver (localhost or Vercel)
// to a local n8n webhook via the quiver-aqg-bridge PNA proxy (http://127.0.0.1:5689/mirror).
// Off by default so regular users never make local network requests.

export const LS_N8N_MIRROR_ENABLED = 'quiver.n8nMirrorEnabled';
export const LS_N8N_MIRROR_URL = 'quiver.n8nMirrorUrl';
export const DEFAULT_N8N_MIRROR_URL = 'http://127.0.0.1:5689/mirror';

export function syncMirrorFromQueryString() {
  if (typeof window === 'undefined' || !window.location?.search) return;
  try {
    const params = new URLSearchParams(window.location.search);
    const flag = params.get('n8n');
    if (flag === '1' || flag === 'true') {
      localStorage.setItem(LS_N8N_MIRROR_ENABLED, '1');
    } else if (flag === '0' || flag === 'false') {
      localStorage.removeItem(LS_N8N_MIRROR_ENABLED);
    }
    const customUrl = params.get('n8nUrl');
    if (customUrl && /^https?:\/\//i.test(customUrl)) {
      localStorage.setItem(LS_N8N_MIRROR_URL, customUrl.replace(/\/+$/, ''));
    }
  } catch {
    // Ignore storage/URL errors in restricted environments
  }
}

export function isN8nMirrorEnabled() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(LS_N8N_MIRROR_ENABLED) === '1';
  } catch {
    return false;
  }
}

export function getN8nMirrorUrl() {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_N8N_MIRROR_URL) : '';
    return (stored || DEFAULT_N8N_MIRROR_URL).replace(/\/+$/, '');
  } catch {
    return DEFAULT_N8N_MIRROR_URL;
  }
}

export function setN8nMirrorEnabled(enabled, url = null) {
  try {
    if (typeof localStorage === 'undefined') return;
    if (enabled) localStorage.setItem(LS_N8N_MIRROR_ENABLED, '1');
    else localStorage.removeItem(LS_N8N_MIRROR_ENABLED);
    if (url && /^https?:\/\//i.test(url)) {
      localStorage.setItem(LS_N8N_MIRROR_URL, url.replace(/\/+$/, ''));
    }
  } catch {
    // Ignore storage errors
  }
}

export function mirrorToN8n(channel, payload = {}) {
  if (!isN8nMirrorEnabled() || typeof fetch !== 'function') return false;
  const baseUrl = getN8nMirrorUrl();
  const url = `${baseUrl}/${encodeURIComponent(String(channel || 'aqg'))}`;
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : 'node';
  const body = JSON.stringify({
    ...payload,
    origin,
    sentAt: new Date().toISOString(),
  });

  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(2500)
      : undefined;
    Promise.resolve(
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        ...(signal ? { signal } : {}),
      }),
    ).catch(() => {});
  } catch {
    // Never disrupt Quiver execution
  }
  return true;
}

syncMirrorFromQueryString();

if (typeof window !== 'undefined') {
  window.quiverN8nMirror = {
    enable: (url) => setN8nMirrorEnabled(true, url),
    disable: () => setN8nMirrorEnabled(false),
    status: () => ({ enabled: isN8nMirrorEnabled(), url: getN8nMirrorUrl() }),
    ping: () => mirrorToN8n('ping', { event: 'manual_ping' }),
  };
}
