// Pure helpers for the taker page (unit-tested in taker-utils.test.ts).

export function formatMmSs(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// Short answers read as seconds ("4.2s"); a minute or more falls back to mm:ss.
export function formatDuration(ms) {
  const n = Number(ms) || 0;
  return n < 60_000 ? `${(Math.floor(Math.max(0, n) / 100) / 10).toFixed(1)}s` : formatMmSs(n);
}

// rows: { idx, wrong, avg_time_ms|null }. Returns a new array; 'default' keeps quiz order.
export function sortStats(rows, mode) {
  const out = [...rows];
  if (mode === 'wrong') return out.sort((a, b) => b.wrong - a.wrong || a.idx - b.idx);
  if (mode === 'slowest') {
    return out.sort((a, b) => (b.avg_time_ms ?? -1) - (a.avg_time_ms ?? -1) || a.idx - b.idx);
  }
  return out.sort((a, b) => a.idx - b.idx);
}

// Kahoot: 500 base + up to 500 for speed. No streak bonus.
export function kahootPoints(timeMs, limitS) {
  return Math.round(500 + 500 * Math.max(0, 1 - timeMs / (limitS * 1000)));
}

// The server shuffles choices; map the displayed position back to the original index.
export function originalIndex(variant, displayIdx) {
  return variant.choice_order?.[displayIdx] ?? displayIdx;
}
