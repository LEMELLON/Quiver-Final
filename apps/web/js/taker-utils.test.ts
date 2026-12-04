import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module without types
import {
  formatDuration,
  formatMmSs,
  formatModeLabel,
  formatVariantType,
  friendlyDbError,
  kahootPoints,
  originalIndex,
  sortStats,
} from "./taker-utils.js";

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

describe("formatVariantType", () => {
  it("formats known variant types and falls back for unknown ones", () => {
    expect(formatVariantType("mcq")).toBe("MCQ");
    expect(formatVariantType("true_false")).toBe("True / False");
    expect(formatVariantType("checkbox")).toBe("Checkbox");
    expect(formatVariantType("sentence")).toBe("Sentence");
    expect(formatVariantType("situational")).toBe("Situational");
    expect(formatVariantType("short_essay")).toBe("short essay");
    expect(formatVariantType("")).toBe("");
  });
});

describe("formatModeLabel", () => {
  it("formats taker mode labels with optional exam level", () => {
    expect(formatModeLabel("normal", 2)).toBe("Normal Exam (Level 2)");
    expect(formatModeLabel("normal", null)).toBe("Normal Exam");
    expect(formatModeLabel("kahoot_solo")).toBe("Kahoot Solo");
    expect(formatModeLabel("flashcard")).toBe("Flashcards (FSRS)");
    expect(formatModeLabel("tiered")).toBe("Tiered Mastery");
    expect(formatModeLabel("custom")).toBe("custom");
  });
});

describe("friendlyDbError", () => {
  it("maps known postgres/RPC errors and falls back cleanly", () => {
    expect(friendlyDbError({ message: 'invalid input syntax for type uuid: "abc"' })).toBe(
      "Invalid ID format. Please check the link or QR code."
    );
    expect(friendlyDbError({ message: "forbidden: not a member of this subject" })).toBe(
      "You do not have access to this item."
    );
    expect(friendlyDbError({ message: "unauthorized" })).toBe("Please sign in to continue.");
    expect(friendlyDbError({ message: "already answered" })).toBe("This question was already submitted.");
    expect(friendlyDbError({ message: "network timeout" })).toBe("network timeout");
    expect(friendlyDbError(null, "Fallback message.")).toBe("Fallback message.");
    expect(friendlyDbError({}, "Fallback message.")).toBe("Fallback message.");
  });
});
