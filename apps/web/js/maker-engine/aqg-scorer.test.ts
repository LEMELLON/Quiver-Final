import { describe, it, expect } from 'vitest';
// @ts-expect-error JS module without types
import { extractCandidateFeatures, scoreWithAdaptiveWeights, FEATURE_NAMES } from './aqg-scorer.js';
// @ts-expect-error JS module without types
import { AQG_WEIGHTS } from './aqg-weights.js';

const topic = new Set(['database', 'index']);
const good = { draft_stem: 'A ___ is a data structure that speeds up lookups in a database table.', correct_answer: 'index', indicator: 'definition' };
const bad = { draft_stem: '### This ___:', correct_answer: 'it', indicator: 'cloze' };

describe('aqg-scorer', () => {
  it('extracts all features as finite numbers', () => {
    const f = extractCandidateFeatures(good, topic);
    expect(Object.keys(f).sort()).toEqual([...FEATURE_NAMES].sort());
    for (const v of Object.values(f)) expect(Number.isFinite(v)).toBe(true);
  });
  it('detects indicator, markdown, colon, pronoun', () => {
    const f = extractCandidateFeatures(bad, topic);
    expect(f.ind_cloze).toBe(1);
    expect(f.ind_definition).toBe(0);
    expect(f.hasMarkdownToken).toBe(1);
    expect(f.endsWithColon).toBe(1);
    const g = extractCandidateFeatures(good, topic);
    expect(g.docTopicMatch).toBe(1);
    expect(g.endsWithTerminalPunct).toBe(1);
  });
  it('scores within 0..100 and ranks good above bad', () => {
    const a = scoreWithAdaptiveWeights(good, topic);
    const b = scoreWithAdaptiveWeights(bad, topic);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(100);
    expect(a).toBeGreaterThan(b);
  });
  it('honors custom weights and defaults to 50 with zero weights', () => {
    expect(scoreWithAdaptiveWeights(good, topic, { bias: 0, w: {} })).toBe(50);
    expect(AQG_WEIGHTS.bias).toBeTypeOf('number');
  });
  it('is fast', () => {
    scoreWithAdaptiveWeights(good, topic);
    const t = performance.now();
    for (let i = 0; i < 50; i++) scoreWithAdaptiveWeights(good, topic);
    expect((performance.now() - t) / 50).toBeLessThan(5);
  });
});
