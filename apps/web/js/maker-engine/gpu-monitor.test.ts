import { describe, expect, it, vi } from 'vitest';
import {
  getGpuOffloadPolicy,
  getOllamaKeepAliveForPolicy,
  offloadOllamaModel,
  preloadOllamaModel,
  probeOllamaGpuStatus,
  summarizeGpuState,
  isChatCapableModelName,
  detectLoadedGpuModels,
  findVramConflicts,
  pickDefaultLoadedGpuModel,
  offloadAllDetectedOllamaModels,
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

  it('filters out OCR, embedding, and whisper models in isChatCapableModelName', () => {
    expect(isChatCapableModelName('qwen3:4b')).toBe(true);
    expect(isChatCapableModelName('llama3.2:3b')).toBe(true);
    expect(isChatCapableModelName('paddleocr-vl:latest')).toBe(false);
    expect(isChatCapableModelName('nomic-embed-text:latest')).toBe(false);
    expect(isChatCapableModelName('bge-m3')).toBe(false);
    expect(isChatCapableModelName('whisper-large-v3')).toBe(false);
  });

  it('detectLoadedGpuModels aggregates WebGPU, other tabs, Ollama (excluding OCR from usable), and LM Studio', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('11434/api/ps')) {
        return {
          ok: true,
          json: async () => ({
            models: [
              { name: 'qwen3:4b', size_vram: 2800 * 1024 * 1024 },
              { name: 'paddleocr-vl', size_vram: 900 * 1024 * 1024 },
            ],
          }),
        };
      }
      if (url.includes('11434/api/tags')) {
        return { ok: true, json: async () => ({ models: [] }) };
      }
      if (url.includes('1234/api/v0/models')) {
        return {
          ok: true,
          json: async () => ({
            data: [{ id: 'mistral-7b-instruct', state: 'loaded', size_vram: 4200 * 1024 * 1024 }],
          }),
        };
      }
      return { ok: false };
    });

    const inv = await detectLoadedGpuModels({
      webgpuStatus: { loaded: true, presetKey: 'medium', params: '1.5B', vramMB: 1630 },
      otherTabModels: [{ presetKey: 'small', vramMB: 945 }],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(inv.allLoaded).toHaveLength(5);
    expect(inv.usableChatModels.map((m) => m.model)).toEqual(['medium', 'qwen3:4b', 'mistral-7b-instruct']);
    expect(inv.totalVramMB).toBe(1630 + 945 + 2800 + 900 + 4200);
  });

  it('findVramConflicts ignores cloud providers and same-model reloads, flags cross-engine/multi-model', () => {
    const allLoaded = [
      { id: 'qwen-browser::medium', engine: 'qwen-browser', provider: 'qwen-browser', model: 'medium' },
      { id: 'ollama::qwen3:4b', engine: 'ollama', provider: 'openai-compatible', model: 'qwen3:4b' },
    ];
    expect(findVramConflicts({ allLoaded, targetProvider: 'gemini', targetModel: 'gemini-2.5-flash' })).toEqual([]);
    expect(findVramConflicts({ allLoaded, targetProvider: 'qwen-browser', targetModel: 'large' })).toHaveLength(1);
    expect(findVramConflicts({ allLoaded, targetProvider: 'openai-compatible', targetModel: 'qwen3:4b' })).toHaveLength(1);
    expect(findVramConflicts({ allLoaded, targetProvider: 'openai-compatible', targetModel: 'llama3:8b' })).toHaveLength(2);
  });

  it('pickDefaultLoadedGpuModel auto-defaults for local/unset providers while respecting saved cloud API keys', () => {
    const usable = [
      { provider: 'openai-compatible', model: 'llama3:8b', label: 'Ollama · llama3:8b' },
      { provider: 'openai-compatible', model: 'qwen3:4b', label: 'Ollama · qwen3:4b' },
    ];

    const cloudRes = pickDefaultLoadedGpuModel({
      usableChatModels: usable,
      currentProvider: 'gemini',
      currentModel: 'gemini-2.5-flash',
      hasSavedCloudKey: true,
    });
    expect(cloudRes.shouldAutoSwitch).toBe(false);
    expect(cloudRes.recommended?.model).toBe('qwen3:4b');

    const localRes = pickDefaultLoadedGpuModel({
      usableChatModels: usable,
      currentProvider: 'qwen-browser',
      currentModel: 'medium',
      hasSavedCloudKey: false,
    });
    expect(localRes.shouldAutoSwitch).toBe(true);
    expect(localRes.recommended?.model).toBe('qwen3:4b');
  });

  it('offloadAllDetectedOllamaModels offloads every resident Ollama model including OCR', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    const res = await offloadAllDetectedOllamaModels(
      { loaded: [{ name: 'qwen3:4b' }, { name: 'paddleocr-vl' }, { name: 'qwen3:4b' }] },
      'http://localhost:11434',
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect(res.offloaded).toEqual(['qwen3:4b', 'paddleocr-vl']);
    expect(res.failed).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
