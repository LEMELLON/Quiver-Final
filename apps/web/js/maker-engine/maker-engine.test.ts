import { describe, expect, it, vi } from 'vitest';

vi.mock('../qwen-local.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../qwen-local.js')>();
  return {
    ...actual,
    qwenGenerate: vi.fn(),
  };
});
import {
  cleanExtractedText,
  fuzzyIncludes,
  narrowQuestionSnippet,
  normalizeTermKeyLoose,
  toClampPrompt,
} from './text-utils.js';
import {
  FAST_SINGLE_PASS_PROMPT,
  TIER_SYSTEM_PROMPTS,
  buildPagesPrompt,
  formatTierSystemPrompt,
  mergeTerms,
  safeParseAIJson,
} from './prompt-builders.js';
import {
  LS_CHUNK_TOKENS,
  MAX_CHUNK_TOKENS,
  MIN_CHUNK_TOKENS,
  createScanSession,
  estimateScanPlan,
  generateQuestionsWithAI,
  getConfiguredChunkTokens,
  parseAiQuestions,
  resolveAnswerLocation,
  runSingleScanPass,
  serializeScanSession,
} from './scan-pipeline.js';
import {
  applyFieldSync,
  deriveClampQuestionText,
  deriveTargetTerm,
  getFieldSyncState,
  getUnderivableReason,
  inferManualQuestionFields,
  initFieldSyncBaseline,
  keepFieldAsIs,
  parseAnswerListItems,
  reconcileFieldSync,
} from './field-sync.js';
import {
  clearModelListCache,
  detectModelsDirect,
  normalizeOpenAiBaseUrl,
} from './ai-provider.js';

describe('maker-engine text-utils', () => {
  it('cleans broken OCR hyphenation and collapses whitespace', () => {
    expect(cleanExtractedText('Data-\n base   sys-\ntems')).toBe('Database systems');
  });

  it('matches across punctuation and list conjunctions (and/or)', () => {
    const hay = 'Confidentiality, integrity, and availability are the three goals.';
    expect(fuzzyIncludes(hay, 'Confidentiality integrity availability')).toBe(true);
    expect(fuzzyIncludes(hay, 'Confidentiality, integrity or availability')).toBe(true);
  });

  it('narrows a multi-bullet snippet to the matching item', () => {
    const raw = '• CPU — executes instructions. • RAM — volatile working memory. • SSD — persistent storage.';
    const res = narrowQuestionSnippet(raw, {
      questionText: '___ — volatile working memory.',
      answerSnippet: 'RAM',
      targetTerm: 'RAM',
    });
    expect(res.narrowed).toBe(true);
    expect(res.snippet).toContain('RAM');
    expect(res.snippet).not.toContain('CPU');
  });

  it('strips leading term (and article) for clamp prompt', () => {
    expect(toClampPrompt('The CPU executes instructions.', 'CPU')).toBe('___ executes instructions.');
    expect(toClampPrompt('Encapsulation bundles data and methods.', 'Encapsulation')).toBe('___ bundles data and methods.');
  });

  it('normalizes term keys loosely across plural, punctuation, and case variants', () => {
    expect(normalizeTermKeyLoose('Protocols')).toBe('protocol');
    expect(normalizeTermKeyLoose('protocol.')).toBe('protocol');
    expect(normalizeTermKeyLoose('PROTOCOL!')).toBe('protocol');

    expect(normalizeTermKeyLoose('Binary Trees')).toBe('binary tree');
    expect(normalizeTermKeyLoose('Binary Tree,')).toBe('binary tree');
    expect(normalizeTermKeyLoose('  binary  tree! ')).toBe('binary tree');

    expect(normalizeTermKeyLoose('Policies')).toBe(normalizeTermKeyLoose('Policy'));
    expect(normalizeTermKeyLoose('Indexes')).toBe(normalizeTermKeyLoose('Index'));
  });
});

describe('maker-engine prompt-builders', () => {
  it('merges terms deduplicating by normalized key and builds exclusion block', () => {
    const merged = mergeTerms(['CPU', 'RAM'], ['cpu.', 'SSD']);
    expect(merged).toEqual(['CPU', 'RAM', 'SSD']);
    const prompt = formatTierSystemPrompt('BASE', merged);
    expect(prompt).toContain('Previously covered terms');
    expect(prompt).toContain('SSD');
  });

  it('parses fenced JSON safely', () => {
    const parsed = safeParseAIJson('```json\n{"collections":[{"targetTerm":"RAM"}]}\n```');
    expect(parsed).toEqual({ collections: [{ targetTerm: 'RAM' }] });
  });

  it('defines FAST_SINGLE_PASS_PROMPT with Tier 1/2 and definitionType instructions', () => {
    expect(FAST_SINGLE_PASS_PROMPT).toContain('FAST SINGLE-PASS SCAN');
    expect(FAST_SINGLE_PASS_PROMPT).toContain('"tier": 1');
    expect(FAST_SINGLE_PASS_PROMPT).toContain('"tier": 2');
    expect(FAST_SINGLE_PASS_PROMPT).toContain('"definitionType"');
  });

  it('keeps compact prompt sizes under 3200 chars', () => {
    expect(FAST_SINGLE_PASS_PROMPT.length).toBeLessThan(3200);
    expect(TIER_SYSTEM_PROMPTS[1].length).toBeLessThan(3200);
  });

  it('caps pages at 3500 chars and strips repeated header/footer boilerplate across 3+ pages', () => {
    const longBody = 'A'.repeat(4200);
    const pages = [
      { pageNumber: 1, text: `CS101 Lecture Notes\n${longBody}\nUniversity Footer 2026` },
      { pageNumber: 2, text: 'CS101 Lecture Notes\nUnique content on page two.\nUniversity Footer 2026' },
      { pageNumber: 3, text: 'CS101 Lecture Notes\nUnique content on page three.\nUniversity Footer 2026' },
    ];
    const prompt = buildPagesPrompt(pages);
    expect(prompt).not.toContain('CS101 Lecture Notes');
    expect(prompt).not.toContain('University Footer 2026');
    expect(prompt).toContain('Unique content on page two.');
    expect(prompt).toContain('Unique content on page three.');
    const page1Match = prompt.match(/--- Page 1 ---\n([\s\S]*?)\n\n--- Page 2 ---/);
    expect(page1Match).not.toBeNull();
    expect((page1Match?.[1] || '').length).toBeLessThanOrEqual(3500);
  });
});

describe('maker-engine scan-pipeline', () => {
  const pages = [
    { pageNumber: 1, text: 'SQL Injection occurs when untrusted input alters a query.' },
    { pageNumber: 2, text: 'Parameterized queries prevent this attack completely.' },
  ];

  it('resolves answer inside snippet vs outside on another page', () => {
    expect(resolveAnswerLocation('SQL Injection', 'SQL Injection occurs when untrusted input alters a query.', 1, null, pages))
      .toEqual({ answerSnippet: 'SQL Injection', answerScope: 'inside', answerPage: null });

    expect(resolveAnswerLocation('SQL Injection', 'Parameterized queries prevent this attack completely.', 2, 1, pages))
      .toEqual({ answerSnippet: 'SQL Injection', answerScope: 'outside', answerPage: 1 });
  });

  it('parses Tier 1 new and Tier 2 extension inheriting parent term and answer', () => {
    const registry = new Map();
    const t1Raw = JSON.stringify({
      collections: [
        {
          targetTerm: 'SQL Injection',
          sourcePage: 1,
          questionSnippet: 'SQL Injection occurs when untrusted input alters a query.',
          answerSnippet: 'SQL Injection',
          variants: {
            clamp: {
              sentence: 'SQL Injection occurs when untrusted input alters a query.',
              choices: ['SQL Injection', 'XSS', 'CSRF', 'DoS'],
              correctAnswerIndex: 0,
            },
          },
        },
      ],
    });
    const t1 = parseAiQuestions(t1Raw, 1, 1, registry, pages);
    expect(t1).toHaveLength(1);
    expect(t1[0].target_term).toBe('SQL Injection');
    expect(t1[0].answer_scope).toBe('inside');

    const t2Raw = JSON.stringify({
      collections: [
        {
          targetTerm: 'SQL Injection',
          sourcePage: 2,
          definitionType: 'extension',
          questionSnippet: 'Parameterized queries prevent this attack completely.',
          answerSnippet: 'Parameterized queries',
          variants: {
            clamp: {
              sentence: 'SQL Injection is prevented by parameterized queries.',
              choices: ['SQL Injection', 'XSS', 'CSRF', 'DoS'],
              correctAnswerIndex: 0,
            },
          },
        },
      ],
    });
    const t2 = parseAiQuestions(t2Raw, 2, 2, registry, pages);
    expect(t2).toHaveLength(1);
    expect(t2[0].definition_type).toBe('extension');
    expect(t2[0].answer_snippet).toBe('SQL Injection');
    expect(t2[0].answer_scope).toBe('outside');
    expect(t2[0].answer_page).toBe(1);
  });

  it('parses fast mode respecting per-item tier: 2 and definitionType: extension with registry', () => {
    const registry = new Map();
    const fastRaw = JSON.stringify({
      collections: [
        {
          targetTerm: 'SQL Injection',
          sourcePage: 1,
          tier: 1,
          definitionType: 'new',
          questionSnippet: 'SQL Injection occurs when untrusted input alters a query.',
          answerSnippet: 'SQL Injection',
          variants: {
            clamp: {
              sentence: 'SQL Injection occurs when untrusted input alters a query.',
              choices: ['SQL Injection', 'XSS', 'CSRF', 'DoS'],
              correctAnswerIndex: 0,
            },
          },
        },
        {
          targetTerm: 'SQL Injection',
          sourcePage: 2,
          tier: 2,
          definitionType: 'extension',
          questionSnippet: 'Parameterized queries prevent this attack completely.',
          answerSnippet: 'Parameterized queries',
          variants: {
            clamp: {
              sentence: 'SQL Injection is prevented by parameterized queries.',
              choices: ['SQL Injection', 'XSS', 'CSRF', 'DoS'],
              correctAnswerIndex: 0,
            },
          },
        },
      ],
    });

    const parsed = parseAiQuestions(fastRaw, 1, 'fast', registry, pages);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].tier).toBe(1);
    expect(parsed[0].definition_type).toBe('new');
    expect(parsed[0].answer_scope).toBe('inside');

    expect(parsed[1].tier).toBe(2);
    expect(parsed[1].definition_type).toBe('extension');
    expect(parsed[1].target_term).toBe('SQL Injection');
    expect(parsed[1].answer_snippet).toBe('SQL Injection');
    expect(parsed[1].answer_scope).toBe('outside');
    expect(parsed[1].answer_page).toBe(1);
  });
});

describe('maker-engine field-sync', () => {
  function makeQ(overrides = {}) {
    const q = {
      target_term: 'Mitosis',
      source_snippet: 'Mitosis is the division of a cell nucleus.',
      question_snippet: 'Mitosis is the division of a cell nucleus.',
      answer_snippet: 'Mitosis',
      answer_scope: 'inside',
      defaultVariant: {
        variant_type: 'mcq',
        stem_style: 'blank',
        question_text: '___ is the division of a cell nucleus.',
      },
      ...overrides,
    };
    initFieldSyncBaseline(q);
    return q;
  }

  it('derives target term and blanked stem', () => {
    const q = makeQ();
    expect(deriveTargetTerm(q)).toBe('Mitosis');
    expect(deriveClampQuestionText(q)).toBe('___ is the division of a cell nucleus.');
  });

  it('auto-follows untouched fields when snippets change, but flags hand-edited fields', () => {
    const q = makeQ();
    q.answer_snippet = 'cell nucleus';
    const res = reconcileFieldSync(q);
    expect(res.termChanged).toBe(true);
    expect(q.target_term).toBe('cell nucleus');
    expect(q.defaultVariant.question_text).toBe('Mitosis is the division of a ___.');

    // Hand-edit stem, then change snippet -> should not overwrite; reports desynced
    q.defaultVariant.question_text = 'Custom hand-edited stem?';
    q.question_snippet = 'Mitosis is nuclear division.';
    q.answer_snippet = 'Mitosis';
    const res2 = reconcileFieldSync(q);
    expect(res2.questionChanged).toBe(false);
    expect(getFieldSyncState(q, 'question').state).toBe('desynced');

    expect(applyFieldSync(q, 'question')).toBe(true);
    expect(q.defaultVariant.question_text).toBe('___ is nuclear division.');
    expect(getFieldSyncState(q, 'question').state).toBe('synced');

    q.target_term = 'Custom Term';
    keepFieldAsIs(q, 'term');
    expect(getFieldSyncState(q, 'term').state).toBe('synced');
  });

  it('reports underivable reason for answer-outside and answer-not-in-question', () => {
    const outsideQ = makeQ({
      question_snippet: 'Parameterized queries prevent this attack completely.',
      answer_snippet: 'SQL Injection',
      answer_scope: 'outside',
    });
    expect(getUnderivableReason(outsideQ, 'question')).toBe('the answer is outside the source');

    const missingQ = makeQ({
      question_snippet: 'Parameterized queries prevent this attack completely.',
      answer_snippet: 'SQL Injection',
      answer_scope: 'inside',
    });
    expect(getUnderivableReason(missingQ, 'question')).toBe('the answer isn’t inside the question snippet');
  });
});

describe('maker-engine ai-provider', () => {
  it('normalizes OpenAI-compatible base URLs', () => {
    expect(normalizeOpenAiBaseUrl('localhost:11434')).toBe('http://localhost:11434/v1');
    expect(normalizeOpenAiBaseUrl('http://localhost:1234/v1/chat/completions')).toBe('http://localhost:1234/v1');
    expect(normalizeOpenAiBaseUrl('')).toBe('https://api.openai.com/v1');
  });

  it('caches detectModelsDirect results, bypasses on force: true, and resets on clearModelListCache', async () => {
    const origFetch = globalThis.fetch;
    clearModelListCache();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [
          { id: 'gpt-4o-mini' },
          { id: 'gpt-4o' },
          { id: 'dall-e-3' },
        ],
      }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const first = await detectModelsDirect({ provider: 'openai', apiKey: 'sk-test' });
      const second = await detectModelsDirect({ provider: 'openai', apiKey: 'sk-test' });
      expect(first).toEqual(['gpt-4o', 'gpt-4o-mini']);
      expect(second).toEqual(['gpt-4o', 'gpt-4o-mini']);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await detectModelsDirect({ provider: 'openai', apiKey: 'sk-test', force: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      clearModelListCache();
      await detectModelsDirect({ provider: 'openai', apiKey: 'sk-test' });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      clearModelListCache();
      globalThis.fetch = origFetch;
    }
  });
});

describe('maker-engine generateQuestionsWithAI abort & progress', () => {
  const samplePages = [
    { pageNumber: 1, text: 'SQL Injection occurs when untrusted input alters a query.' },
    { pageNumber: 2, text: 'Parameterized queries prevent this attack completely.' },
  ];

  const geminiPass1Response = {
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                collections: [
                  {
                    targetTerm: 'SQL Injection',
                    sourcePage: 1,
                    questionSnippet: 'SQL Injection occurs when untrusted input alters a query.',
                    answerSnippet: 'SQL Injection',
                    variants: {
                      clamp: {
                        sentence: 'SQL Injection occurs when untrusted input alters a query.',
                        choices: ['SQL Injection', 'XSS', 'CSRF', 'DoS'],
                        correctAnswerIndex: 0,
                      },
                    },
                  },
                ],
              }),
            },
          ],
        },
      },
    ],
  };

  function createMemoryStorage(initial: Record<string, string> = {}): Storage {
    const map = new Map<string, string>(Object.entries(initial));
    return {
      get length() { return map.size; },
      clear() { map.clear(); },
      getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
      key(i: number) { return Array.from(map.keys())[i] ?? null; },
      removeItem(k: string) { map.delete(k); },
      setItem(k: string, v: string) { map.set(k, String(v)); },
    };
  }

  it('returns Pass 1 questions with stoppedEarly and completedPasses when aborted after pass_done (pass 1)', async () => {
    const origFetch = globalThis.fetch;
    const hasOrigStorage = 'localStorage' in globalThis;
    const origStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: createMemoryStorage({
        'quiver.aiProvider': 'gemini',
        'quiver.byokKey': 'test-key',
      }),
    });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => geminiPass1Response,
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const controller = new AbortController();
    const events: Array<Record<string, unknown>> = [];

    try {
      const result = await generateQuestionsWithAI(samplePages, {
        mode: 'deep',
        signal: controller.signal,
        onProgress: (evt) => {
          events.push(evt);
          if (evt.stage === 'pass_done' && evt.pass === 1) {
            controller.abort();
          }
        },
      });

      expect(result).toHaveLength(1);
      expect(result[0].target_term).toBe('SQL Injection');
      expect((result as unknown as { stoppedEarly?: boolean }).stoppedEarly).toBe(true);
      expect((result as unknown as { completedPasses?: number }).completedPasses).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const passDoneEvt = events.find((e) => e.stage === 'pass_done' && e.pass === 1);
      expect(passDoneEvt).toBeDefined();
      expect(passDoneEvt?.questionsCount).toBe(1);
      expect(passDoneEvt?.coveredPages).toEqual([1]);
    } finally {
      globalThis.fetch = origFetch;
      if (hasOrigStorage) {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          writable: true,
          value: origStorage,
        });
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('throws with err.isCancelled === true when aborted before any pass returns', async () => {
    const origFetch = globalThis.fetch;
    const hasOrigStorage = 'localStorage' in globalThis;
    const origStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: createMemoryStorage({
        'quiver.aiProvider': 'gemini',
        'quiver.byokKey': 'test-key',
      }),
    });

    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return {
        ok: true,
        json: async () => geminiPass1Response,
      };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      let caught: (Error & { isCancelled?: boolean }) | null = null;
      try {
        await generateQuestionsWithAI(samplePages, {
          mode: 'deep',
          signal: controller.signal,
          onProgress: (evt) => {
            if (evt.stage === 'pass_start' && evt.pass === 1) {
              controller.abort();
            }
          },
        });
      } catch (err) {
        caught = err as Error & { isCancelled?: boolean };
      }

      expect(caught).not.toBeNull();
      expect(caught?.isCancelled).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      if (hasOrigStorage) {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          writable: true,
          value: origStorage,
        });
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('supports pass-by-pass session checkpoint serialization, restoration, and onTiming phases', async () => {
    const origFetch = globalThis.fetch;
    const hasOrigStorage = 'localStorage' in globalThis;
    const origStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: createMemoryStorage({
        'quiver.aiProvider': 'gemini',
        'quiver.byokKey': 'test-key',
      }),
    });

    const pass2Response = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  collections: [
                    {
                      targetTerm: 'SQL Injection',
                      sourcePage: 2,
                      definitionType: 'extension',
                      questionSnippet: 'Parameterized queries prevent this attack completely.',
                      answerSnippet: 'Parameterized queries',
                      variants: {
                        clamp: {
                          sentence: 'SQL Injection is prevented by parameterized queries.',
                          choices: ['SQL Injection', 'XSS', 'CSRF', 'DoS'],
                          correctAnswerIndex: 0,
                        },
                      },
                    },
                  ],
                }),
              },
            ],
          },
        },
      ],
    };

    let callCount = 0;
    const fetchMock = vi.fn(async () => {
      callCount += 1;
      return {
        ok: true,
        json: async () => (callCount === 1 ? geminiPass1Response : pass2Response),
      };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const timingEvents: Array<{ phase: string; connectMs: number; totalMs: number }> = [];

    try {
      const session1 = createScanSession(samplePages, { mode: 'deep' });
      const pass1Res = await runSingleScanPass(session1, 1, {
        onTiming: (evt) => timingEvents.push(evt),
      });

      expect(pass1Res.questions).toHaveLength(1);
      expect(pass1Res.completedPasses).toBe(1);
      expect(pass1Res.stoppedEarly).toBe(false);

      expect(timingEvents.map((e) => e.phase)).toEqual(['connecting', 'connected', 'done']);
      for (const evt of timingEvents) {
        expect(typeof evt.connectMs).toBe('number');
        expect(typeof evt.totalMs).toBe('number');
      }

      session1.savedCount += pass1Res.questions.length;
      const checkpoint = serializeScanSession(session1, { pageStart: 1, pageEnd: 2 });
      expect(checkpoint.completedPasses).toBe(1);
      expect(checkpoint.totalPasses).toBe(3);
      expect(checkpoint.accumulatedTerms).toContain('SQL Injection');
      expect(checkpoint.termRegistry.length).toBe(1);

      const session2 = createScanSession(samplePages, { mode: 'deep', checkpoint });
      expect(session2.completedPasses).toBe(1);
      expect(session2.savedCount).toBe(1);
      expect(session2.termRegistry.size).toBe(1);

      const pass2Res = await runSingleScanPass(session2, 2);
      expect(pass2Res.questions).toHaveLength(1);
      expect(pass2Res.questions[0].definition_type).toBe('extension');
      expect(pass2Res.questions[0].answer_snippet).toBe('SQL Injection');
      expect(pass2Res.questions[0].answer_scope).toBe('outside');
      expect(pass2Res.questions[0].answer_page).toBe(1);
      expect(pass2Res.completedPasses).toBe(2);
    } finally {
      globalThis.fetch = origFetch;
      if (hasOrigStorage) {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          writable: true,
          value: origStorage,
        });
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('estimates multiple chunks for large multi-page docs and splits Gemini scan into multiple fetch calls', async () => {
    const bigPages = Array.from({ length: 12 }, (_, i) => ({
      pageNumber: i + 1,
      text: `Page ${i + 1}: ` + 'Detailed study material about distributed consensus and fault tolerance. '.repeat(45),
    }));

    const geminiPlan = estimateScanPlan(bigPages, { provider: 'gemini', mode: 'fast' });
    const customPlan = estimateScanPlan(bigPages, { provider: 'openai-compatible', mode: 'fast' });
    expect(geminiPlan.chunkCount).toBeGreaterThan(1);
    expect(customPlan.chunkCount).toBeGreaterThan(1);
    expect(geminiPlan.estTokensPerReq).toBeGreaterThan(0);

    const origFetch = globalThis.fetch;
    const hasOrigStorage = 'localStorage' in globalThis;
    const origStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: createMemoryStorage({
        'quiver.aiProvider': 'gemini',
        'quiver.byokKey': 'test-key',
      }),
    });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify({ collections: [] }) }],
            },
          },
        ],
      }),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      const session = createScanSession(bigPages, { mode: 'fast', maxChunkTokens: 3500 });
      await runSingleScanPass(session, 1);
      expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    } finally {
      globalThis.fetch = origFetch;
      if (hasOrigStorage) {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          writable: true,
          value: origStorage,
        });
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  }, 15000);

  it('clamps getConfiguredChunkTokens to [400, 3500] and falls back to provider defaults', () => {
    const hasOrigStorage = 'localStorage' in globalThis;
    const origStorage = globalThis.localStorage;
    const storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storage,
    });

    try {
      expect(MIN_CHUNK_TOKENS).toBe(400);
      expect(MAX_CHUNK_TOKENS).toBe(3500);
      expect(getConfiguredChunkTokens('gemini')).toBe(1200);
      expect(getConfiguredChunkTokens('qwen-browser')).toBe(800);
      expect(getConfiguredChunkTokens('openai-compatible')).toBe(800);

      storage.setItem(LS_CHUNK_TOKENS, '150');
      expect(getConfiguredChunkTokens('gemini')).toBe(400);

      storage.setItem(LS_CHUNK_TOKENS, '9000');
      expect(getConfiguredChunkTokens('gemini')).toBe(3500);

      storage.setItem(LS_CHUNK_TOKENS, '1800');
      expect(getConfiguredChunkTokens('gemini')).toBe(1800);

      storage.setItem(LS_CHUNK_TOKENS, 'invalid');
      expect(getConfiguredChunkTokens('openai')).toBe(1200);
    } finally {
      if (hasOrigStorage) {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          writable: true,
          value: origStorage,
        });
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  it('estimates different chunk counts and budgets in estimateScanPlan for maxChunkTokens 600 vs 2500', () => {
    const multiPages = Array.from({ length: 8 }, (_, i) => ({
      pageNumber: i + 1,
      text: `Page ${i + 1}: ` + 'Consensus protocols tolerate crash faults across replicated state machines. '.repeat(28),
    }));

    const smallPlan = estimateScanPlan(multiPages, { provider: 'openai', mode: 'fast', maxChunkTokens: 600 });
    const largePlan = estimateScanPlan(multiPages, { provider: 'openai', mode: 'fast', maxChunkTokens: 2500 });

    expect(smallPlan.chunkTokensBudget).toBe(600);
    expect(largePlan.chunkTokensBudget).toBe(2500);
    expect(smallPlan.docTokensTotal).toBe(largePlan.docTokensTotal);
    expect(smallPlan.docTokensTotal).toBeGreaterThan(0);
    expect(smallPlan.chunkCount).toBeGreaterThan(largePlan.chunkCount);
  });
});

describe('maker-engine parseAnswerListItems & inferManualQuestionFields', () => {
  it('parses bulleted, numbered, lettered, and semicolon-separated answer lists into unique items', () => {
    expect(parseAnswerListItems('• Alpha\n• Beta\n• Alpha\n- Gamma\n* Delta')).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Delta',
    ]);
    expect(parseAnswerListItems('1. First\n2. Second; a) Third; b) Fourth')).toEqual([
      'First',
      'Second',
      'Third',
      'Fourth',
    ]);
    expect(parseAnswerListItems('')).toEqual([]);
  });

  it('infers checkbox choices, indices, and stem from 4-item answer list', () => {
    const q = {
      question_snippet: 'Primary goals of information security',
      answer_snippet: '• Confidentiality\n• Integrity\n• Availability\n• Non-repudiation',
      variants: [
        {
          variant_type: 'checkbox',
          question_text: '',
          choices: ['', '', '', ''],
        },
      ],
      activeVariantIndex: 0,
      answerKey: {
        correct_answer_index: 0,
        correct_answer_indices: null,
      },
    };

    const res = inferManualQuestionFields(q);
    expect(res.changed).toBe(true);
    expect(q.variants[0].choices).toEqual([
      'Confidentiality',
      'Integrity',
      'Availability',
      'Non-repudiation',
    ]);
    expect(q.answerKey.correct_answer_indices).toEqual([0, 1, 2, 3]);
    expect(q.answerKey.correct_answer_index).toBeNull();
    expect(q.variants[0].question_text).toBe(
      'Which of the following are Primary goals of information security? (Select all that apply)',
    );
  });

  it('infers true_false declarative stem, True/False choices, and True default index', () => {
    const q = {
      question_snippet: 'TCP guarantees reliable ordered delivery.',
      source_snippet: 'TCP guarantees reliable ordered delivery.',
      variants: [
        {
          variant_type: 'true_false',
          question_text: '___',
          choices: [],
        },
      ],
      activeVariantIndex: 0,
      answerKey: {
        correct_answer_index: null,
      },
    };

    const res = inferManualQuestionFields(q);
    expect(res.changed).toBe(true);
    expect(q.variants[0].question_text).toBe('TCP guarantees reliable ordered delivery.');
    expect(q.variants[0].choices).toEqual(['True', 'False']);
    expect(q.answerKey.correct_answer_index).toBe(0);
  });

  it('infers mcq clamp stem and first choice from snippets', () => {
    const q = {
      question_snippet: 'Mitosis is the division of a cell nucleus.',
      answer_snippet: 'Mitosis',
      answer_scope: 'inside',
      variants: [
        {
          variant_type: 'mcq',
          question_text: '',
          choices: ['', '', '', ''],
        },
      ],
      activeVariantIndex: 0,
      answerKey: {
        correct_answer_index: null,
        correct_answer_indices: [1],
      },
    };

    const res = inferManualQuestionFields(q);
    expect(res.changed).toBe(true);
    expect(q.variants[0].question_text).toBe('___ is the division of a cell nucleus.');
    expect(q.variants[0].choices).toEqual(['Mitosis', '', '', '']);
    expect(q.answerKey.correct_answer_index).toBe(0);
    expect(q.answerKey.correct_answer_indices).toBeNull();
  });

  it('infers sentence stem and expected_text_answers from snippets', () => {
    const q = {
      question_snippet: 'HTTP uses port 80 by default.',
      answer_snippet: '80',
      answer_scope: 'inside',
      variants: [
        {
          variant_type: 'sentence',
          question_text: '',
        },
      ],
      activeVariantIndex: 0,
      answerKey: {
        expected_text_answers: [],
      },
    };

    const res = inferManualQuestionFields(q);
    expect(res.changed).toBe(true);
    expect(q.variants[0].question_text).toBe('HTTP uses port ___ by default.');
    expect(q.answerKey.expected_text_answers).toEqual(['80']);
  });
});

describe('maker-engine Qwen Q1-Q5 fixes', () => {
  it('Q1: QWEN_LOCAL_SYSTEM_PROMPT is under 1200 chars, and QWEN_LOCAL_JSON_SCHEMA is valid JSON schema with questions array', async () => {
    const { QWEN_LOCAL_SYSTEM_PROMPT, QWEN_LOCAL_JSON_SCHEMA } = await import('./prompt-builders.js');
    expect(typeof QWEN_LOCAL_SYSTEM_PROMPT).toBe('string');
    expect(QWEN_LOCAL_SYSTEM_PROMPT.length).toBeLessThan(1200);

    const schema = typeof QWEN_LOCAL_JSON_SCHEMA === 'string'
      ? JSON.parse(QWEN_LOCAL_JSON_SCHEMA)
      : QWEN_LOCAL_JSON_SCHEMA;
    expect(schema).toBeTypeOf('object');
    expect(schema.properties).toBeDefined();
    expect(schema.properties.questions).toBeDefined();
    expect(schema.required).toContain('questions');
  });

  it('Q2: runTierPass retries once on empty/malformed output and throws AI_PARSE_EMPTY when both fail', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const store: Record<string, string> = {
      'quiver.aiProvider': 'openai-compatible',
      'quiver.byokBaseUrl': 'http://localhost:11434/v1',
      'quiver.byokModel': 'qwen3:4b',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        message: { content: 'not valid json' },
        choices: [{ message: { content: 'not valid json' } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const contentPages = [{ page: 1, text: 'Short.' }];
    await expect(
      runTierPass(1, contentPages, new Map(), [], [], {})
    ).rejects.toThrowError(
      expect.objectContaining({
        code: 'AI_PARSE_EMPTY',
      })
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('Q3: ensureProviderReady permits small 0.5B for both generate (AQG) and rewrite', async () => {
    const { ensureProviderReady } = await import('./ai-provider.js');
    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'small',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });

    expect(() => ensureProviderReady('Missing key', { purpose: 'generate' })).not.toThrow();
    expect(() => ensureProviderReady('Missing key', { purpose: 'rewrite' })).not.toThrow();
    vi.unstubAllGlobals();
  });

  it('Q4: safeParseAIJson strips both closed <think>...</think> and unclosed <think>... blocks', async () => {
    const { safeParseAIJson } = await import('./prompt-builders.js');
    const closed = '<think>internal thoughts</think>{"questions": []}';
    const unclosed = '{"questions": [{"id": 1}]} <think>unclosed thoughts';

    expect(safeParseAIJson(closed)).toEqual({ questions: [] });
    expect(safeParseAIJson(unclosed)).toEqual({ questions: [{ id: 1 }] });
  });

  it('Q5: stripChoicePrefix, verifyAndRepairChoiceIndex, and recoverTruncatedJsonQuestions work correctly', async () => {
    const { stripChoicePrefix, verifyAndRepairChoiceIndex } = await import('./scan-pipeline.js');
    const { recoverTruncatedJsonQuestions } = await import('./prompt-builders.js');

    expect(stripChoicePrefix('A. Choice one')).toBe('Choice one');
    expect(stripChoicePrefix('B) Choice two')).toBe('Choice two');
    expect(stripChoicePrefix('1. Choice three')).toBe('Choice three');

    const choices = ['Apple', 'Banana', 'Cherry'];
    const repaired = verifyAndRepairChoiceIndex(choices, 5, 'Banana');
    expect(repaired).toBe(1);

    const outOfBounds = verifyAndRepairChoiceIndex(choices, 5, 'Orange');
    expect(outOfBounds).toBeNull();

    const truncated = '{"questions": [{"question": "What is 2+2?", "choices": ["3", "4"]}, {"question": "Incomp';
    const recovered = recoverTruncatedJsonQuestions(truncated);
    expect(recovered).toBeDefined();
    expect(recovered.questions).toHaveLength(1);
    expect(recovered.questions[0].question).toBe('What is 2+2?');
  });

  it('callAi passes { systemPrompt, userPrompt, json, jsonSchema } as a single options object to qwenGenerate', async () => {
    const { callAi } = await import('./ai-provider.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();

    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'medium',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });

    const schema = { type: 'object', properties: { questions: { type: 'array' } }, required: ['questions'] };
    qwenMock
      .mockResolvedValueOnce('not valid json')
      .mockResolvedValueOnce('{"questions":[]}');

    const result = await callAi('SYS_PROMPT', 'USR_PROMPT', { json: true, jsonSchema: schema, temperature: 0.4 });
    expect(result).toBe('{"questions":[]}');
    expect(qwenMock).toHaveBeenCalledTimes(2);
    expect(qwenMock.mock.calls[0]).toHaveLength(1);
    expect(qwenMock.mock.calls[0][0]).toMatchObject({
      systemPrompt: 'SYS_PROMPT',
      userPrompt: 'USR_PROMPT',
      json: true,
      jsonSchema: schema,
      temperature: 0.4,
    });
    expect(qwenMock.mock.calls[1]).toHaveLength(1);
    expect(qwenMock.mock.calls[1][0]).toMatchObject({
      systemPrompt: 'SYS_PROMPT',
      userPrompt: 'USR_PROMPT',
      json: true,
      jsonSchema: schema,
      temperature: 0.1,
    });
    vi.unstubAllGlobals();
  });

  it('runTierPass emits chunk_start, chunk_retry, and chunk_error via onActivity', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const store: Record<string, string> = {
      'quiver.aiProvider': 'openai-compatible',
      'quiver.byokBaseUrl': 'http://localhost:11434/v1',
      'quiver.byokModel': 'qwen3:4b',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        message: { content: 'not valid json' },
        choices: [{ message: { content: 'not valid json' } }],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    type ActivityEvent = {
      type: string;
      pass: number;
      chunkIndex: number;
      totalChunks: number;
      pageRange: string;
      estTokens: number;
      questionCount: number;
      rawText: string;
      error: string | null;
    };
    const events: ActivityEvent[] = [];
    const contentPages = [{ pageNumber: 1, text: 'Short.' }];
    await expect(
      runTierPass(1, contentPages, new Map(), [], contentPages, {
        pass: 1,
        chunkIndex: 0,
        totalChunks: 1,
        onActivity: (evt: ActivityEvent) => events.push(evt),
      })
    ).rejects.toThrowError();

    expect(events.map((e) => e.type)).toEqual(['chunk_start', 'chunk_retry', 'chunk_error']);
    expect(events[0]).toMatchObject({
      type: 'chunk_start',
      pass: 1,
      chunkIndex: 0,
      totalChunks: 1,
      pageRange: '1',
    });
    expect(events[0].estTokens).toBeGreaterThan(0);
    expect(typeof events[0].sentPrompt).toBe('string');
    expect(events[0].sentPrompt.length).toBeGreaterThan(0);
    expect(events[0].sentPrompt.length).toBeLessThanOrEqual(6200);
    expect(events[1].rawText).toBe('not valid json');
    expect(events[2].questionCount).toBe(0);
    expect(events[2].error).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('extractNlCandidates handles slide-friendly colon/dash definitions, acronym expansions, and heading+bullet pairs', async () => {
    const { extractNlCandidates } = await import('./nl-aqg.js');
    const pages = [
      {
        pageNumber: 3,
        text: [
          'RBAC (Role-Based Access Control)',
          'Firewall: filters incoming and outgoing network traffic',
          'Encryption — scrambles plaintext into unreadable ciphertext',
          'Hashing - produces a fixed-length digest from input data',
          'Security Measures',
          '- Confidentiality',
          '- Integrity',
          '- Availability',
        ].join('\n'),
      },
    ];

    const candidates = extractNlCandidates(pages);
    const rbac = candidates.find((c) => c.target_term === 'RBAC');
    expect(rbac).toBeDefined();
    expect(rbac?.indicator).toBe('acronym');
    expect(rbac?.correct_answer).toBe('Role-Based Access Control');
    expect(rbac?.draft_stem).toBe('What does RBAC stand for?');

    const fw = candidates.find((c) => c.target_term === 'Firewall');
    expect(fw).toBeDefined();
    expect(fw?.correct_answer).toBe('Firewall');

    const enc = candidates.find((c) => c.target_term === 'Encryption');
    expect(enc).toBeDefined();
    expect(enc?.correct_answer).toBe('Encryption');

    const hash = candidates.find((c) => c.target_term === 'Hashing');
    expect(hash).toBeDefined();
    expect(hash?.correct_answer).toBe('Hashing');

    const hb = candidates.find((c) => c.target_term === 'Security Measures');
    expect(hb).toBeDefined();
    expect(hb?.indicator).toBe('enumeration');
    expect(hb?.correct_answer).toBe('Confidentiality');
    expect(hb?.peer_terms).toEqual(['Integrity', 'Availability']);
  });

  it('runTierPass uses split-judge (Pass 2A repair + Pass 2B distractors) with deterministic shuffle for isLocalQwen', async () => {
    const { runTierPass, buildShuffledMcqChoices } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();

    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'medium',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });

    qwenMock
      .mockResolvedValueOnce(JSON.stringify({
        items: [
          { id: 0, keep: true, repaired_stem: '' },
          { id: 1, keep: false, repaired_stem: '' },
          { id: 2, keep: true, repaired_stem: '' },
        ],
      }))
      .mockResolvedValueOnce(JSON.stringify({
        items: [
          { id: 0, distractors: ['MAC', 'DAC', 'ABAC'] },
          { id: 1, distractors: ['A. Load balancer', 'B. Switch', 'C. Hub'] },
        ],
      }));

    const pages = [
      {
        pageNumber: 2,
        text: [
          'RBAC (Role-Based Access Control)',
          'MFA (Multi-Factor Authentication)',
          'Firewall: filters incoming and outgoing network traffic',
        ].join('\n'),
      },
    ];

    const events: Array<{ type: string; sentPrompt?: string; questionCount?: number }> = [];
    const result = await runTierPass(1, pages, new Map(), [], pages, {
      onActivity: (evt: { type: string; sentPrompt?: string; questionCount?: number }) => events.push(evt),
    });

    expect(qwenMock).toHaveBeenCalledTimes(2);
    expect(events.map((e) => e.type)).toEqual(['chunk_start', 'chunk_done']);
    expect(events[0].sentPrompt).toContain('Judge and repair these 3 candidate items');
    expect(events[0].sentPrompt?.length).toBeLessThanOrEqual(6200);
    expect(result).toHaveLength(2);

    expect(result[0]).toMatchObject({
      source_page: 2,
      target_term: 'RBAC',
      answer_snippet: 'Role-Based Access Control',
      question_text: 'What does RBAC stand for?',
    });
    expect(result[0].choices[result[0].correct_answer_index]).toBe('Role-Based Access Control');
    expect(result[0].choices).toHaveLength(4);

    // Deterministic shuffle check
    const expectedShuffle = buildShuffledMcqChoices(
      'Role-Based Access Control',
      ['MAC', 'DAC', 'ABAC'],
      'What does RBAC stand for?|RBAC',
    );
    expect(result[0].choices).toEqual(expectedShuffle?.choices);
    expect(result[0].correct_answer_index).toBe(expectedShuffle?.correct_answer_index);

    // Strips choice prefixes from distractors
    expect(result[1].choices).toContain('Load balancer');
    expect(result[1].choices[result[1].correct_answer_index]).toBe('Firewall');

    vi.unstubAllGlobals();
  });

  it('runTierPass falls back to minimal-schema direct generation and infers page/term/location when <1 NL candidates', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();

    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'medium',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });

    qwenMock.mockResolvedValueOnce(JSON.stringify({
      questions: [
        {
          sourceSnippet: 'Zero trust.',
          question: 'Which security model assumes no implicit trust inside the network?',
          answer: 'Zero trust',
          distractors: ['A. Perimeter defense', 'B. Zero trust', 'C. Air-gapped network', 'D. Implicit trust'],
        },
      ],
    }));

    const pages = [
      { pageNumber: 1, text: 'Overview' },
      { pageNumber: 4, text: 'Zero trust.' },
    ];

    const events: Array<{ type: string; sentPrompt?: string }> = [];
    const result = await runTierPass(1, pages, new Map(), [], pages, {
      onActivity: (evt: { type: string; sentPrompt?: string }) => events.push(evt),
    });

    expect(qwenMock).toHaveBeenCalledTimes(1);
    expect(events.map((e) => e.type)).toEqual(['chunk_start', 'chunk_done']);
    expect(events[0].sentPrompt).toContain('sourceSnippet');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      source_page: 4,
      target_term: 'Zero trust',
      answer_snippet: 'Zero trust',
      answer_scope: 'inside',
    });
    expect(result[0].choices).toHaveLength(4);
    expect(result[0].choices[result[0].correct_answer_index]).toBe('Zero trust');
    expect(result[0].choices).toContain('Perimeter defense');

    vi.unstubAllGlobals();
  });

  it('extractNlCandidates extracts >= 5 grounded candidates from 4-page 1Database Security.pdf sample with inline bullets, =, Copyright, and kerning', async () => {
    const { extractNlCandidates } = await import('./nl-aqg.js');
    const dbSecurityPages = [
      {
        pageNumber: 1,
        text: 'D a t a b a s e Security Issues Presented by: Prof. Navathe Date: 2026-01-10 » Types of Security Measures » Access Control » I n f e r e n c e Control Copyright © 2016 Ramez Elmasri Slide 30-1',
      },
      {
        pageNumber: 2,
        text: 'D i s c r e t i ona r y Access Control (DAC) = grants or revokes privileges to individual users. M a nd a t o r y Access Control (MAC) classifies data and users into security levels. Copyright © 2016 Ramez Elmasri Slide 30-2',
      },
      {
        pageNumber: 3,
        text: 'Flow control prevents information from flowing to unauthorized subjects. Encryption converts plaintext into unreadable ciphertext. Slide 30-3',
      },
      {
        pageNumber: 4,
        text: 'Inference means deducing sensitive information from non-sensitive data queries. Audit trails track all database access events for accountability. Slide 30-4',
      },
    ];

    const candidates = extractNlCandidates(dbSecurityPages, { maxCandidates: 20 });
    expect(candidates.length).toBeGreaterThanOrEqual(5);
    for (const c of candidates) {
      expect(c.correct_answer).toBeTruthy();
      expect(c.draft_stem).toBeTruthy();
      expect(c.source_snippet).not.toContain('Copyright');
      expect(c.source_snippet).not.toContain('Slide 30-');
    }
    const hasDiscretionary = candidates.some((c) => /Discretionary/i.test(c.target_term) || /Discretionary/i.test(c.source_snippet));
    expect(hasDiscretionary).toBe(true);
  });

  it('runTierPass triggers split-judge (not raw slides) on 4-page 1Database Security.pdf sample and supports grounded stem repair', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();

    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'medium',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });

    const dbSecurityPages = [
      {
        pageNumber: 1,
        text: 'D a t a b a s e Security Issues » Access Control » I n f e r e n c e Control Copyright © 2016 Ramez Elmasri Slide 30-1',
      },
      {
        pageNumber: 2,
        text: 'D i s c r e t i ona r y Access Control (DAC) = grants or revokes privileges to users. M a nd a t o r y Access Control (MAC) classifies data into security levels.',
      },
      {
        pageNumber: 3,
        text: 'Flow control prevents information from flowing to unauthorized subjects.',
      },
      {
        pageNumber: 4,
        text: 'Inference means deducing sensitive information from non-sensitive data.',
      },
    ];

    qwenMock
      .mockResolvedValueOnce(JSON.stringify({
        items: [
          { id: 0, keep: true, repaired_stem: 'Polished: Which security measure is listed under Database Security Issues?' },
          { id: 1, keep: true, repaired_stem: '' },
        ],
      }))
      .mockResolvedValueOnce(JSON.stringify({
        items: [
          { id: 0, distractors: ['Syntax highlighting', 'Garbage collection', 'Loop unrolling'] },
          { id: 1, distractors: ['MAC', 'RBAC', 'ABAC'] },
        ],
      }));

    const events: Array<{ type: string; sentPrompt?: string }> = [];
    const result = await runTierPass(1, dbSecurityPages, new Map(), [], dbSecurityPages, {
      onActivity: (evt: { type: string; sentPrompt?: string }) => events.push(evt),
    });

    expect(qwenMock).toHaveBeenCalledTimes(2);
    const callArg = qwenMock.mock.calls[0][0] as { systemPrompt: string; userPrompt: string };
    expect(callArg.systemPrompt).toContain('strict quiz-item editor');
    expect(callArg.userPrompt).toContain('Judge and repair');
    expect(callArg.userPrompt).toContain('source_snippet');
    expect(callArg.userPrompt).not.toContain('Here is the extracted document text, broken into pages/slides:');
    const pass2Arg = qwenMock.mock.calls[1][0] as { systemPrompt: string; userPrompt: string };
    expect(pass2Arg.systemPrompt).toContain('multiple-choice distractors');

    expect(result).toHaveLength(2);
    expect(result[0].question_text).toBe('Polished: Which security measure is listed under Database Security Issues?');
    expect(result[1].question_text).toBeTruthy();

    vi.unstubAllGlobals();
  });
});


describe('maker-engine split-judge (3-stage salvage)', () => {
  const qwenStore = () => {
    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'medium',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });
  };

  it('exports split-judge prompts/schemas and keeps parseQwenFilterResponse exported', async () => {
    const pb = await import('./prompt-builders.js');
    const sp = await import('./scan-pipeline.js');
    expect(pb.QWEN_SPLIT_REPAIR_PROMPT).toContain('source_snippet');
    expect(pb.QWEN_SPLIT_REPAIR_PROMPT).not.toMatch(/distractors"/);
    expect(pb.QWEN_SPLIT_REPAIR_JSON_SCHEMA.properties.items.items.required).toEqual(['id', 'keep', 'repaired_stem']);
    expect(pb.QWEN_SPLIT_DISTRACTORS_JSON_SCHEMA.properties.items.items.required).toEqual(['id', 'distractors']);
    expect(typeof sp.parseQwenFilterResponse).toBe('function');
  });

  it('Stage 1 dedupNlCandidates merges same-answer near-duplicate stems and keeps the richer snippet', async () => {
    const { dedupNlCandidates } = await import('./scan-pipeline.js');
    const out = dedupNlCandidates([
      { draft_stem: '___ converts plaintext into ciphertext.', correct_answer: 'Encryption', source_snippet: 'short' },
      { draft_stem: '___ converts plaintext into unreadable ciphertext.', correct_answer: 'encryption', source_snippet: 'Encryption converts plaintext into unreadable ciphertext.' },
      { draft_stem: '___ track all database access events.', correct_answer: 'Audit trails', source_snippet: 'x' },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].source_snippet).toBe('Encryption converts plaintext into unreadable ciphertext.');
  });

  it('JS gate rejects meta-reference and leaking repairs (falls back to draft) and drops cross-batch duplicates', async () => {
    const { gateRepairedStems } = await import('./scan-pipeline.js');
    const enc = { draft_stem: '___ converts plaintext into ciphertext.', correct_answer: 'Encryption' };
    const flow = { draft_stem: '___ prevents information from flowing to unauthorized subjects.', correct_answer: 'Flow control' };
    const encDup = { draft_stem: '___ converts plaintext into ciphertext', correct_answer: 'Encryption' };
    const out = gateRepairedStems([
      { cand: enc, repaired: 'As described in the text, ___ converts plaintext into ciphertext.' },
      { cand: flow, repaired: 'Flow control prevents information from flowing to unauthorized subjects?' },
      { cand: encDup, repaired: '___ converts plaintext into ciphertext.' },
    ]);
    expect(out.map((g: { stem: string }) => g.stem)).toEqual([
      '___ converts plaintext into ciphertext.',
      '___ prevents information from flowing to unauthorized subjects.',
    ]);
  });

  it('runTierPass Pass 2A applies grounded repair, gate falls back on meta stems, Pass 2B runs only on survivors', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();
    qwenStore();

    const pages = [{
      pageNumber: 3,
      text: 'Flow control prevents information from flowing to unauthorized subjects. Encryption converts plaintext into unreadable ciphertext. Audit trails track all database access events for accountability.',
    }];
    const { extractNlCandidates } = await import('./nl-aqg.js');
    const cands = extractNlCandidates(pages, { maxCandidates: 24, stemStyle: 'predicate' });
    expect(cands.length).toBeGreaterThanOrEqual(2);

    qwenMock
      .mockResolvedValueOnce(JSON.stringify({
        items: cands.map((_c: unknown, id: number) => ({
          id,
          keep: id < 2,
          repaired_stem: id === 0 ? 'As described in the text, what is ___?' : 'Repaired: ___ is the grounded concept here?',
        })),
      }))
      .mockResolvedValueOnce(JSON.stringify({
        items: [
          { id: 0, distractors: ['Alpha', 'Beta', 'Gamma'] },
          { id: 1, distractors: ['Delta', 'Epsilon', 'Zeta'] },
        ],
      }));

    const result = await runTierPass(1, pages, new Map(), [], pages, { onActivity: () => {} });
    expect(qwenMock).toHaveBeenCalledTimes(2);
    const pass2B = qwenMock.mock.calls[1][0] as { userPrompt: string; jsonSchema: unknown };
    expect(pass2B.userPrompt).toContain('Write 3 distractors for each of these 2 items');
    expect(result).toHaveLength(2);
    expect(result[0].question_text).toBe(cands[0].draft_stem);
    expect(result[1].question_text).toBe('Repaired: ___ is the grounded concept here?');
    expect(result[0].choices).toHaveLength(4);
    expect(result[0].choices[result[0].correct_answer_index]).toBe(cands[0].correct_answer);
    expect(result[0].choices).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Gamma']));
    vi.unstubAllGlobals();
  });

  it('runTierPass Pass 2B gracefully backfills distractors from peer terms when the distractor call is unparseable', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();
    qwenStore();

    const pages = [{ pageNumber: 1, text: 'Security Measures\n• Confidentiality\n• Integrity\n• Availability' }];
    const { extractNlCandidates } = await import('./nl-aqg.js');
    const cands = extractNlCandidates(pages, { maxCandidates: 24 });
    const hbIdx = cands.findIndex((c: { indicator: string }) => c.indicator === 'enumeration');
    expect(hbIdx).toBeGreaterThanOrEqual(0);

    qwenMock
      .mockResolvedValueOnce(JSON.stringify({
        items: cands.map((_c: unknown, id: number) => ({ id, keep: id === hbIdx, repaired_stem: '' })),
      }))
      .mockResolvedValue('not json at all');

    const result = await runTierPass(1, pages, new Map(), [], pages, { onActivity: () => {} });
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result[0].choices[result[0].correct_answer_index]).toBe(cands[hbIdx].correct_answer);
    expect(result[0].choices).toEqual(expect.arrayContaining(cands[hbIdx].peer_terms));
    vi.unstubAllGlobals();
  });

  it('isLocalSmallQwenModel / isQwenModel covers all Qwen & QwQ options across providers', async () => {
    const { isLocalSmallQwenModel, isQwenModel } = await import('./ai-provider.js');
    expect(isQwenModel('qwen-browser', 'small')).toBe(true);
    expect(isQwenModel('qwen-browser', 'xlarge')).toBe(true);
    expect(isLocalSmallQwenModel('openai-compatible', 'qwen3:4b')).toBe(true);
    expect(isLocalSmallQwenModel('openai-compatible', 'qwq:32b')).toBe(true);
    expect(isLocalSmallQwenModel('openai', 'qwen2.5-72b-instruct')).toBe(true);
    expect(isLocalSmallQwenModel('openai-compatible', 'llama3:8b')).toBe(false);
    expect(isLocalSmallQwenModel('gemini', 'gemini-2.5-flash')).toBe(false);
  });

  it('runTierPass runs AQG split-judge on small 0.5B and skips minimal fallback when 0 candidates exist', async () => {
    const { runTierPass } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();

    const store: Record<string, string> = {
      'quiver.aiProvider': 'qwen-browser',
      'quiver.qwenBrowserModel': 'small',
    };
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store[key] || null,
      setItem: (key: string, val: string) => { store[key] = val; },
    });

    const pages = [{ pageNumber: 1, text: 'Just a short narrative remark without definitions.' }];
    const result = await runTierPass(1, pages, new Map(), [], pages, { onActivity: () => {} });
    expect(result).toEqual([]);
    expect(qwenMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('generateQuestionFromSnippet uses AQG split-judge for Qwen MCQ before direct prompt', async () => {
    const { generateQuestionFromSnippet } = await import('./scan-pipeline.js');
    const { qwenGenerate } = await import('../qwen-local.js');
    const qwenMock = vi.mocked(qwenGenerate);
    qwenMock.mockReset();
    qwenStore();

    qwenMock
      .mockResolvedValueOnce(JSON.stringify({
        items: [{ id: 0, keep: true, repaired_stem: '___ enforces strict role-based permissions.' }],
      }))
      .mockResolvedValueOnce(JSON.stringify({
        items: [{ id: 0, distractors: ['DAC', 'MAC', 'ACL'] }],
      }));

    const snippet = 'RBAC (Role-Based Access Control) enforces strict role-based permissions in databases.';
    const q = await generateQuestionFromSnippet(snippet, 'mcq', { pageNo: 3 });
    expect(qwenMock).toHaveBeenCalledTimes(2);
    expect(q.source_page).toBe(3);
    expect(q.choices).toHaveLength(4);
    expect(q.choices[q.correct_answer_index]).toBe('Role-Based Access Control');
    vi.unstubAllGlobals();
  });

  it('estimateScanPlan returns total token fields and sets usesAqg=true for Qwen vs false for Gemini', async () => {
    const pages = [
      {
        pageNumber: 1,
        text: 'Confidentiality: ensures data is only accessible to authorized users.\nIntegrity: protects data from unauthorized modification.',
      },
    ];
    const qwenPlan = estimateScanPlan(pages, { provider: 'qwen-browser', model: 'medium', mode: 'fast' });
    const geminiPlan = estimateScanPlan(pages, { provider: 'gemini', model: 'gemini-2.5-flash', mode: 'deep' });

    expect(qwenPlan.usesAqg).toBe(true);
    expect(qwenPlan.totalPasses).toBe(1);
    expect(qwenPlan.estTotalTokens).toBe(qwenPlan.estInputTokensTotal + qwenPlan.estOutputTokensTotal);
    expect(qwenPlan.estTotalTokens).toBeGreaterThan(0);

    expect(geminiPlan.usesAqg).toBe(false);
    expect(geminiPlan.totalPasses).toBe(3);
    expect(geminiPlan.totalRequests).toBe(geminiPlan.chunkCount * 3);
    expect(geminiPlan.estTotalTokens).toBe(geminiPlan.estInputTokensTotal + geminiPlan.estOutputTokensTotal);
  });
});
