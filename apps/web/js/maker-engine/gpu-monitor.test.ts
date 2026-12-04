import { describe, expect, it, vi } from 'vitest';
import {
  getGpuOffloadPolicy,
  getOllamaKeepAliveForPolicy,
  offloadOllamaModel,
  preloadOllamaModel,
  probeOllamaGpuStatus,
  summarizeGpuState,
} from './gpu-monitor.js';

describe('gpu-monitor', () => {
  it('gets default gpu offload policy and keep alive mappings', () => {
    expect(typeof localStorage).toBe('undefined');
    expect(getGpuOffloadPolicy()).toBe('idle-90s');
    expect(getOllamaKeepAliveForPolicy('keep-warm')).toBe('30m');
    expect(getOllamaKeepAliveForPolicy('idle-90s')).toBe('90s');
    expect(getOllamaKeepAliveForPolicy('after-scan')).toBe('0');
    expect(getOllamaKeepAliveForPolicy('unknown')).toBe('90s');
  });

  it('probes Ollama GPU status successfully', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/ps')) {
        return {
          ok: true,
          json: async () => ({
            models: [
              {
                name: 'qwen2.5:3b',
                size: 2000000000,
                size_vram: 1500000000,
              },
            ],
          }),
        };
      }
      if (url.includes('/api/tags')) {
        return {
          ok: true,
          json: async () => ({
            models: [{ name: 'qwen2.5:3b' }, { name: 'llama3:8b' }],
          }),
        };
      }
      return { ok: false };
    });

    const status = await probeOllamaGpuStatus('http://localhost:11434/v1', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:11434/api/ps', expect.any(Object));
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:11434/api/tags', expect.any(Object));
    expect(status.reachable).toBe(true);
    expect(status.installed).toEqual([{ name: 'qwen2.5:3b', sizeMB: 0 }, { name: 'llama3:8b', sizeMB: 0 }]);
    expect(status.loaded).toHaveLength(1);
    expect(status.loaded[0].name).toBe('qwen2.5:3b');
    expect(status.loaded[0].sizeVramMB).toBeGreaterThan(0);
  });

  it('handles network error in probeOllamaGpuStatus gracefully', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('Network down'));
    const status = await probeOllamaGpuStatus('http://localhost:11434', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(status).toEqual({
      reachable: false,
      loaded: [],
      installed: [],
    });
  });

  it('offloads Ollama model with keep_alive: 0', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    await offloadOllamaModel('qwen2.5:3b', 'http://localhost:11434', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:11434/api/generate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ model: 'qwen2.5:3b', prompt: '', keep_alive: 0, stream: false }),
      })
    );
  });

  it('preloads Ollama model with keep_alive: 30m', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    await preloadOllamaModel('qwen2.5:3b', 'http://localhost:11434', { fetchImpl: fetchMock as unknown as typeof fetch });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:11434/api/generate',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ model: 'qwen2.5:3b', prompt: '', keep_alive: '30m', stream: false }),
      })
    );
  });

  it('summarizes GPU state correctly', () => {
    const summary = summarizeGpuState({
      webgpuStatus: { loaded: false, vramMB: 0 },
      otherTabModels: [],
      ollamaStatus: { reachable: true, loaded: [{ name: 'qwen', sizeMB: 1000, sizeVramMB: 800 }], installed: ['qwen'] },
      lmStudioStatus: { reachable: false, loaded: [] },
    });
    expect(summary.anyLoaded).toBe(true);
    expect(summary.totalVramMB).toBe(800);
    expect(summary.badgeText).toContain('800MB');
    expect(summary.offlineReady).toBe(true);

    const notReady = summarizeGpuState({
      webgpuStatus: { loaded: false, cached: false, vramMB: 0 },
      otherTabModels: [],
      ollamaStatus: { reachable: false, loaded: [], installed: [] },
      lmStudioStatus: { reachable: false, loaded: [] },
    });
    expect(notReady.offlineReady).toBe(false);

    const cachedReady = summarizeGpuState({
      webgpuStatus: { loaded: false, cached: true, vramMB: 0 },
      otherTabModels: [],
      ollamaStatus: { reachable: false, loaded: [], installed: [] },
      lmStudioStatus: { reachable: false, loaded: [] },
    });
    expect(cachedReady.offlineReady).toBe(true);
  });
});
