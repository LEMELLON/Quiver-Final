export const KAHOOT_LIMIT_MS = 20_000

/** Mirrors submit_live_answer. `streak` is the streak including this answer (1 for the first correct). */
export function points(correct: boolean, elapsedMs: number, limitMs: number, streak: number): number {
  if (!correct) return 0
  const ratio = Math.min(1, Math.max(0, elapsedMs / limitMs))
  return Math.round(500 + 500 * (1 - ratio)) + 100 * Math.min(Math.max(streak - 1, 0), 5)
}

/** Mirrors the live/solo eligibility rule: single-choice types with 2 to 4 choices. */
export const isKahootEligible = (q: { variant: { variant_type: string; choices: string[] } }) =>
  ['mcq', 'true_false', 'situational'].includes(q.variant.variant_type) && q.variant.choices.length >= 2 && q.variant.choices.length <= 4
