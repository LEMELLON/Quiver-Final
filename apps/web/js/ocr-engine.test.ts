import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';
import {
  analyzeImageForOcr,
  sanitizePaddleOcrText,
  extractWordsFromTesseractData,
  createOcrSession,
  DEFAULT_OLLAMA_OCR_MODEL,
} from './ocr-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OCR_DIR = path.resolve(__dirname, '../ocr');

function makeRgbaCanvas(width, height, fillFn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const [r, g, b] = fillFn(x, y);
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return {
    width,
    height,
    toDataURL: () => 'data:image/png;base64,ZmFrZVBORw==',
    getContext: () => ({
      getImageData: () => ({ width, height, data }),
      putImageData: () => {},
    }),
  };
}

describe('ocr-engine visual gate & sanitizer', () => {
  it('rejects tiny and blank canvases', () => {
    const tiny = analyzeImageForOcr(new Uint8ClampedArray(100 * 40 * 4), 100, 40);
    expect(tiny.ok).toBe(false);
    expect(tiny.reason).toBe('too-small');

    const blankData = new Uint8ClampedArray(200 * 100 * 4).fill(245);
    const blank = analyzeImageForOcr(blankData, 200, 100);
    expect(blank.ok).toBe(false);
    expect(blank.reason).toBe('blank-or-low-detail');
  });

  it('accepts high-contrast text-like patterns', () => {
    const canvas = makeRgbaCanvas(200, 100, (x, y) => ((x + y) % 4 === 0 ? [0, 0, 0] : [255, 255, 255]));
    const data = canvas.getContext().getImageData().data;
    const gate = analyzeImageForOcr(data, 200, 100);
    expect(gate.ok).toBe(true);
    expect(gate.contrast).toBeGreaterThan(25);
  });

  it('sanitizes PaddleOCR-VL refusals, sequential numbers, and repetition loops', () => {
    expect(sanitizePaddleOcrText('There is no readable text in this image.').rejected).toBe(true);
    expect(sanitizePaddleOcrText('1 2 3 4 5 6 7 8 9 10 11 12').rejected).toBe(true);

    const repeatedLines = [
      'Photosynthesis converts light energy into chemical energy.',
      'Photosynthesis converts light energy into chemical energy.',
      'Photosynthesis converts light energy into chemical energy.',
      'Photosynthesis converts light energy into chemical energy.',
      'Photosynthesis converts light energy into chemical energy.',
    ].join('\n');
    const truncRes = sanitizePaddleOcrText(repeatedLines);
    expect(truncRes.rejected).toBe(false);
    expect(truncRes.truncated).toBe(true);

    const clean = sanitizePaddleOcrText('<|ref|>Photosynthesis is the process.<|/ref|>');
    expect(clean.rejected).toBe(false);
    expect(clean.text).toBe('Photosynthesis is the process.');
  });
});

describe('extractWordsFromTesseractData', () => {
  it('supports both flat v5 words and nested v7 blocks', () => {
    const v5 = extractWordsFromTesseractData({
      words: [{ text: 'Hello', bbox: { x0: 1, y0: 2, x1: 3, y1: 4 } }],
    });
    expect(v5).toHaveLength(1);
    expect(v5[0].text).toBe('Hello');

    const v7 = extractWordsFromTesseractData({
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  words: [
                    { text: 'Nested', bbox: { x0: 5, y0: 6, x1: 7, y1: 8 } },
                    { text: 'Word', bbox: { x0: 9, y0: 6, x1: 12, y1: 8 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(v7.map((w) => w.text)).toEqual(['Nested', 'Word']);
  });
});

describe('createOcrSession hybrid routing & fallback', () => {
  it('uses Ollama PaddleOCR-VL when available and offloads on finish()', async () => {
    const calls = [];
    const mockFetch = vi.fn(async (url, init) => {
      calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (String(url).endsWith('/api/ps')) {
        return { ok: true, json: async () => ({ models: [] }) };
      }
      if (String(url).endsWith('/api/tags')) {
        return { ok: true, json: async () => ({ models: [{ name: DEFAULT_OLLAMA_OCR_MODEL, size: 1e9 }] }) };
      }
      if (String(url).endsWith('/api/chat')) {
        return { ok: true, json: async () => ({ message: { content: 'Cell respiration produces ATP.' } }) };
      }
      if (String(url).endsWith('/api/generate')) {
        return { ok: true, json: async () => ({ done: true }) };
      }
      return { ok: false, status: 404 };
    });

    const session = createOcrSession({
      mode: 'auto',
      baseUrl: 'http://localhost:11434',
      fetchImpl: mockFetch,
      tesseractAdapter: vi.fn(async () => ({ text: 'Should not run' })),
    });

    const canvas = makeRgbaCanvas(200, 100, (x, y) => ((x + y) % 4 === 0 ? [0, 0, 0] : [255, 255, 255]));
    const text = await session.recognizeCanvas(canvas);
    expect(text).toBe('Cell respiration produces ATP.');
    expect(session.getStats().paddleCalls).toBe(1);
    expect(session.getStats().tesseractCalls).toBe(0);

    await session.finish();
    expect(calls.some((c) => c.url.endsWith('/api/generate') && c.body?.keep_alive === 0)).toBe(true);
  });

  it('falls back to Tesseract if Ollama PaddleOCR-VL rejects or fails', async () => {
    const mockFetch = vi.fn(async (url) => {
      if (String(url).endsWith('/api/ps')) return { ok: true, json: async () => ({ models: [] }) };
      if (String(url).endsWith('/api/tags')) {
        return { ok: true, json: async () => ({ models: [{ name: DEFAULT_OLLAMA_OCR_MODEL, size: 1e9 }] }) };
      }
      if (String(url).endsWith('/api/chat')) {
        return { ok: true, json: async () => ({ message: { content: 'There is no readable text in this image.' } }) };
      }
      return { ok: false, status: 500 };
    });

    const tesseractAdapter = vi.fn(async () => ({ text: 'Fallback Tesseract output' }));
    const session = createOcrSession({
      mode: 'auto',
      baseUrl: 'http://localhost:11434',
      fetchImpl: mockFetch,
      tesseractAdapter,
    });

    const canvas = makeRgbaCanvas(200, 100, (x, y) => ((x + y) % 4 === 0 ? [0, 0, 0] : [255, 255, 255]));
    const text = await session.recognizeCanvas(canvas);
    expect(text).toBe('Fallback Tesseract output');
    expect(session.getStats().fallbacks).toBe(1);
    expect(session.getStats().tesseractCalls).toBe(1);
  });
});

describe('self-hosted /ocr/ static assets', () => {
  it('bundles all required Tesseract v7 worker, core, and gzipped eng.traineddata files', () => {
    const required = [
      'tesseract.min.js',
      'worker.min.js',
      'core/tesseract-core-lstm.wasm.js',
      'core/tesseract-core-simd-lstm.wasm.js',
      'core/tesseract-core-relaxedsimd-lstm.wasm.js',
      'lang/eng.traineddata.gz',
    ];
    for (const rel of required) {
      const full = path.join(OCR_DIR, rel);
      expect(fs.existsSync(full), `Missing self-hosted OCR asset: ${rel}`).toBe(true);
      expect(fs.statSync(full).size).toBeGreaterThan(1000);
    }
    const gzHeader = fs.readFileSync(path.join(OCR_DIR, 'lang/eng.traineddata.gz')).subarray(0, 2);
    expect(gzHeader[0]).toBe(0x1f);
    expect(gzHeader[1]).toBe(0x8b);
  });
});
