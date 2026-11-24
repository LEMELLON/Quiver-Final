export type Level = 1 | 2 | 3 | 4
export type Rules = { maxTier: 1 | 2 | 3; feedback: 'instant' | 'end'; timerS: number | null; shuffle: boolean }
export type TieredQuestion = { id: string; tier: number; position: number }
export type Answered = { questionId: string; tier: number; correct: boolean }
export type TierStats = { answered: number; correct: number }

export const ADVANCE_ACCURACY = 0.8
export const ADVANCE_MIN_ANSWERS = 5
export const LEVEL_LABEL: Record<Level, string> = {
  1: 'Level 1: Familiarization (no mastery effect)',
  2: 'Level 2: Tiers 1-2 with feedback',
  3: 'Level 3: All tiers, feedback at the end',
  4: 'Level 4: Shuffled and timed',
}

export function levelRules(level: Level): Rules {
  switch (level) {
    case 1: return { maxTier: 1, feedback: 'instant', timerS: null, shuffle: false }
    case 2: return { maxTier: 2, feedback: 'instant', timerS: null, shuffle: false }
    case 3: return { maxTier: 3, feedback: 'end', timerS: null, shuffle: false }
    case 4: return { maxTier: 3, feedback: 'end', timerS: 30, shuffle: true }
    default: throw new Error(`unknown level ${level satisfies never}`)
  }
}

export const accuracy = (s: TierStats) => (s.answered === 0 ? 0 : s.correct / s.answered)
export const canAdvance = (s: TierStats, minAnswers = ADVANCE_MIN_ANSWERS) =>
  s.answered >= minAnswers && accuracy(s) >= ADVANCE_ACCURACY

export function tierStats(answers: Answered[], tier: number): TierStats {
  const at = answers.filter((a) => a.tier === tier)
  return { answered: at.length, correct: at.filter((a) => a.correct).length }
}

// Small deterministic PRNG (mulberry32) seeded from a string so a retry of the same quiz reorders identically.
function rng(seed: string) {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffled<T>(items: T[], seed: string): T[] {
  const out = [...items]
  const rand = rng(seed)
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

/** Questions a level may serve: filtered to its tiers, ordered by tier then position (level 4: shuffled). */
export function questionsForLevel<Q extends TieredQuestion>(qs: Q[], level: Level, seed: string): Q[] {
  const rules = levelRules(level)
  const inTiers = qs.filter((q) => q.tier <= rules.maxTier)
  if (rules.shuffle) return shuffled(inTiers, seed)
  return [...inTiers].sort((a, b) => a.tier - b.tier || a.position - b.position)
}

export type Step<Q> = { kind: 'question'; question: Q; tier: number } | { kind: 'done'; stoppedAtTier: number | null }

/**
 * What to serve next. Levels 1-3 are tier-gated: tier N is served until `canAdvance` (>= 80% over >= 5 answers,
 * or fewer if the tier has fewer questions) unlocks tier N+1. Level 4 is a single shuffled pass, no gating.
 * `stoppedAtTier` is the tier the learner exhausted without reaching 80%, or null when everything was cleared.
 */
export function nextStep<Q extends TieredQuestion>(qs: Q[], level: Level, answers: Answered[], seed: string): Step<Q> {
  const ordered = questionsForLevel(qs, level, seed)
  const done = new Set(answers.map((a) => a.questionId))
  const rules = levelRules(level)
  if (rules.shuffle) {
    const q = ordered.find((x) => !done.has(x.id))
    return q ? { kind: 'question', question: q, tier: q.tier } : { kind: 'done', stoppedAtTier: null }
  }
  for (let tier = 1; tier <= rules.maxTier; tier++) {
    const pool = ordered.filter((q) => q.tier === tier)
    if (pool.length === 0) continue
    if (canAdvance(tierStats(answers, tier), Math.min(ADVANCE_MIN_ANSWERS, pool.length))) continue
    const q = pool.find((x) => !done.has(x.id))
    if (q) return { kind: 'question', question: q, tier }
    return { kind: 'done', stoppedAtTier: tier }
  }
  return { kind: 'done', stoppedAtTier: null }
}
