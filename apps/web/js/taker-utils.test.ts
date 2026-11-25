import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module without types
import { formatDuration, formatMmSs, kahootPoints, originalIndex, sortStats } from "./taker-utils.js";

describe("taker-utils", () => {
  it("formats mm:ss", () => {
    expect(formatMmSs(0)).toBe("00:00");
    expect(formatMmSs(65_900)).toBe("01:05");
    expect(formatMmSs(-5)).toBe("00:00");
  });

  const rows = [
    { idx: 0, wrong: 1, avg_time_ms: 500 },
    { idx: 1, wrong: 3, avg_time_ms: null },
    { idx: 2, wrong: 3, avg_time_ms: 9000 },
  ];
  it("sorts stats", () => {
    expect(sortStats(rows, "default").map((r: { idx: number }) => r.idx)).toEqual([0, 1, 2]);
    expect(sortStats(rows, "wrong").map((r: { idx: number }) => r.idx)).toEqual([1, 2, 0]);
    expect(sortStats(rows, "slowest").map((r: { idx: number }) => r.idx)).toEqual([2, 0, 1]);
  });

  it("scores kahoot without streak", () => {
    expect(kahootPoints(0, 20)).toBe(1000);
    expect(kahootPoints(10_000, 20)).toBe(750);
    expect(kahootPoints(30_000, 20)).toBe(500);
  });

  it("maps shuffled choice indexes", () => {
    expect(originalIndex({ choice_order: [2, 0, 1] }, 0)).toBe(2);
    expect(originalIndex({}, 1)).toBe(1);
  });

  it("maps checkbox selections and tolerates out-of-range", () => {
    const v = { choice_order: [3, 1, 0, 2] };
    expect([0, 2].map((i) => originalIndex(v, i))).toEqual([3, 0]);
    expect(originalIndex(v, 9)).toBe(9); // out of range falls back to display index
    expect(originalIndex({ choice_order: null }, 2)).toBe(2);
  });

  it("sortStats with all-null avg keeps quiz order and does not mutate", () => {
    const r = [
      { idx: 2, wrong: 0, avg_time_ms: null },
      { idx: 0, wrong: 0, avg_time_ms: null },
    ];
    expect(sortStats(r, "slowest").map((x: { idx: number }) => x.idx)).toEqual([0, 2]);
    expect(r[0].idx).toBe(2);
  });
});

describe("formatDuration", () => {
  it("shows one-decimal seconds under a minute, mm:ss above", () => {
    expect(formatDuration(4_250)).toBe("4.2s");
    expect(formatDuration(0)).toBe("0.0s");
    expect(formatDuration(65_900)).toBe("01:05");
  });
});
