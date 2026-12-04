import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_N8N_MIRROR_URL,
  LS_N8N_MIRROR_ENABLED,
  isN8nMirrorEnabled,
  mirrorToN8n,
  setN8nMirrorEnabled,
  syncMirrorFromQueryString,
} from './n8n-mirror.js';

describe('n8n-mirror', () => {
  const store = new Map<string, string>();
  const origLocalStorage = globalThis.localStorage;
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });

  afterEach(() => {
    vi.stubGlobal('localStorage', origLocalStorage);
    vi.stubGlobal('fetch', origFetch);
    vi.stubGlobal('window', origWindow);
    vi.restoreAllMocks();
  });

  it('is disabled by default and never calls fetch when disabled', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(isN8nMirrorEnabled()).toBe(false);
    expect(mirrorToN8n('aqg', { test: true })).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('toggles via ?n8n=1 and ?n8n=0 query string', () => {
    vi.stubGlobal('window', { location: { search: '?n8n=1', origin: 'https://quiver.vercel.app' } });
    syncMirrorFromQueryString();
    expect(store.get(LS_N8N_MIRROR_ENABLED)).toBe('1');
    expect(isN8nMirrorEnabled()).toBe(true);

    vi.stubGlobal('window', { location: { search: '?n8n=0', origin: 'https://quiver.vercel.app' } });
    syncMirrorFromQueryString();
    expect(isN8nMirrorEnabled()).toBe(false);
  });

  it('posts JSON payload to bridge mirror URL when enabled and swallows network failures', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('window', { location: { search: '', origin: 'https://quiver.vercel.app' } });

    setN8nMirrorEnabled(true);
    expect(mirrorToN8n('aqg', { finalCount: 4 })).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${DEFAULT_N8N_MIRROR_URL}/aqg`);
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.finalCount).toBe(4);
    expect(body.origin).toBe('https://quiver.vercel.app');
  });
});
