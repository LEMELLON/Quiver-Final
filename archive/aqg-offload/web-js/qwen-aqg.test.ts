import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { cleanChoicePrefix, parseJsonSafe, validateAndNormalizeItem } from "./qwen-aqg.js";
// @ts-expect-error plain JS module
import { QWEN_PRESETS } from "./qwen-local.js";

describe("parseJsonSafe", () => {
  it("strips think blocks, fences, and trailing commas", () => {
    const raw = '<think>reasoning</think>\n```json\n{"questions":[{"question_text":"Hi",}],}\n```';
    expect(parseJsonSafe(raw)).toEqual({ questions: [{ question_text: "Hi" }] });
  });

  it("recovers complete items from truncated questions array", () => {
    const raw = '{"questions":[{"question_text":"Q1"},{"question_text":"Q2"},{"question_text":"Trun';
    expect(parseJsonSafe(raw)).toEqual({
      questions: [{ question_text: "Q1" }, { question_text: "Q2" }],
    });
  });

  it("throws on empty or non-JSON text", () => {
    expect(() => parseJsonSafe("")).toThrow();
    expect(() => parseJsonSafe("Here are some questions for you.")).toThrow();
  });
});

describe("validateAndNormalizeItem", () => {
  it("strips A./B. prefixes and matches answer_snippet to the right choice index", () => {
    const item = validateAndNormalizeItem({
      variant_type: "mcq",
      question_text: "What converts plaintext to ciphertext?",
      choices: ["A. Hashing", "B. Encryption", "C. Compression", "D. Encoding"],
      correct_answer_index: 0, // wrong index from small model
      answer_snippet: "Encryption",
      source_snippet: "Encryption converts plaintext to ciphertext.",
    });
    expect(item?.choices).toEqual(["Hashing", "Encryption", "Compression", "Encoding"]);
    expect(item?.correct_answer_index).toBe(1);
  });

  it("rejects short, duplicate, or out-of-range/float MCQ items instead of fabricating placeholders", () => {
    expect(validateAndNormalizeItem({
      variant_type: "mcq",
      question_text: "Broken?",
      choices: ["A", "B", "C"],
      correct_answer_index: 0,
    })).toBeNull();

    expect(validateAndNormalizeItem({
      variant_type: "mcq",
      question_text: "Dupes?",
      choices: ["Same", "same", "C", "D"],
      correct_answer_index: 0,
    })).toBeNull();

    expect(validateAndNormalizeItem({
      variant_type: "mcq",
      question_text: "Bad index?",
      choices: ["A", "B", "C", "D"],
      correct_answer_index: 1.5,
    })).toBeNull();

    expect(validateAndNormalizeItem({
      variant_type: "mcq",
      question_text: "Out of range?",
      choices: ["A", "B", "C", "D"],
      correct_answer_index: 9,
    })).toBeNull();
  });

  it("handles true_false text/boolean answers without coercing False to 0", () => {
    const tf = validateAndNormalizeItem({
      variant_type: "true_false",
      question_text: "Hashing is reversible.",
      correct_answer: "False",
    }, { expectedType: "true_false" });
    expect(tf?.correct_answer_index).toBe(1);
    expect(tf?.choices).toEqual(["True", "False"]);

    // Rejects MCQ-like stem when true_false was requested
    expect(validateAndNormalizeItem({
      variant_type: "mcq",
      question_text: "Which of the following is true?",
      choices: ["A", "B", "C", "D"],
      correct_answer_index: 0,
    }, { expectedType: "true_false" })).toBeNull();
  });

  it("enforces in-place blanking for sentence questions", () => {
    const s = validateAndNormalizeItem({
      variant_type: "sentence",
      question_snippet: "Encryption converts plaintext into ciphertext.",
      answer_snippet: "ciphertext",
      question_text: "Ignored stem",
    }, { expectedType: "sentence" });
    expect(s?.question_text).toBe("Encryption converts plaintext into ___.");
    expect(s?.expected_text_answers).toEqual(["ciphertext"]);
  });

  it("cleanChoicePrefix removes leading letter labels", () => {
    expect(cleanChoicePrefix("C) Asymmetric key")).toBe("Asymmetric key");
  });

  it("defines f16 and f32 builds for every Qwen preset for safe fallback switching", () => {
    for (const preset of Object.values(QWEN_PRESETS) as Array<{ idF16: string; idF32: string }>) {
      expect(preset.idF16).toMatch(/q4f16/);
      expect(preset.idF32).toMatch(/q4f32/);
    }
  });
});
