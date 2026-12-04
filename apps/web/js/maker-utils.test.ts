import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import {
  computeDataClassification,
  computeDuplicateMap,
  deriveBlankStem,
  deriveTargetTerm,
  fuzzyIncludes,
  getRequiredSnippetsForType,
  getSourceExt,
  validateQuestionForSave,
} from "./maker-utils.js";

describe("getSourceExt", () => {
  it("distinguishes markdown from plain txt (B10)", () => {
    expect(getSourceExt({ filename: "notes.md", mime_type: "text/plain" })).toBe("md");
    expect(getSourceExt({ filename: "readme.markdown", mime_type: "" })).toBe("md");
    expect(getSourceExt({ filename: "notes.txt", mime_type: "text/plain" })).toBe("txt");
    expect(getSourceExt({ filename: "slides.pptx" })).toBe("pptx");
    expect(getSourceExt({ filename: "chapter.pdf" })).toBe("pdf");
    expect(getSourceExt({ filename: "handout.docx" })).toBe("docx");
    expect(getSourceExt({ filename: "diagram.png" })).toBe("image");
  });
});

describe("fuzzyIncludes & computeDataClassification", () => {
  it("matches ignoring extra whitespace and punctuation", () => {
    expect(fuzzyIncludes("Encryption converts data into ciphertext.", "converts data into ciphertext")).toBe(true);
    expect(fuzzyIncludes("Encryption, converts: data\ninto  ciphertext!", "encryption converts data into ciphertext")).toBe(true);
    expect(fuzzyIncludes("Hello world", "goodbye")).toBe(false);
  });

  it("classifies unclassified, verified, and unverified automatically", () => {
    expect(computeDataClassification({ source_snippet: "", question_snippet: "a", answer_snippet: "b" })).toBe("unclassified");

    const base = {
      source_snippet: "Encryption converts plaintext data into unreadable ciphertext.",
      question_snippet: "Encryption converts plaintext data into unreadable ciphertext.",
      answer_snippet: "ciphertext",
    };
    expect(computeDataClassification(base, "Chapter 1: Encryption converts plaintext data into unreadable ciphertext.")).toBe("verified");
    expect(computeDataClassification(base, "Completely unrelated page text.")).toBe("unverified");
    expect(computeDataClassification({ ...base, answer_snippet: "not in source" })).toBe("unverified");
  });

  it("returns required snippets per variant type", () => {
    expect(getRequiredSnippetsForType("true_false")).toEqual({ source: true, question: true, answer: false });
    expect(getRequiredSnippetsForType("situational")).toEqual({ source: true, question: false, answer: false });
    expect(getRequiredSnippetsForType("mcq")).toEqual({ source: true, question: true, answer: true });
    expect(getRequiredSnippetsForType("checkbox")).toEqual({ source: true, question: true, answer: true });
    expect(getRequiredSnippetsForType("sentence")).toEqual({ source: true, question: true, answer: true });
  });

  it("verifies true_false with source+question and no answer, and situational with source only", () => {
    const pageText = "Chapter 1: Symmetric encryption uses a single shared key for both encryption and decryption.";

    expect(
      computeDataClassification(
        {
          defaultVariant: { variant_type: "true_false" },
          source_snippet: "Symmetric encryption uses a single shared key for both encryption and decryption.",
          question_snippet: "uses a single shared key",
          answer_snippet: "",
        },
        pageText
      )
    ).toBe("verified");

    expect(
      computeDataClassification(
        {
          variant_type: "true_false",
          source_snippet: "Symmetric encryption uses a single shared key.",
          question_snippet: "",
          answer_snippet: "",
        },
        pageText
      )
    ).toBe("unclassified");

    expect(
      computeDataClassification(
        {
          defaultVariant: { variant_type: "situational" },
          source_snippet: "Symmetric encryption uses a single shared key for both encryption and decryption.",
          question_snippet: "",
          answer_snippet: "",
        },
        pageText
      )
    ).toBe("verified");

    expect(
      computeDataClassification(
        {
          variant_type: "situational",
          source_snippet: "Completely absent passage.",
          question_snippet: "",
          answer_snippet: "",
        },
        pageText
      )
    ).toBe("unverified");
  });
});

describe("field sync helpers", () => {
  it("derives target term and blanked stem", () => {
    expect(deriveTargetTerm("  ciphertext. ")).toBe("ciphertext");
    expect(
      deriveBlankStem("Encryption converts data into ciphertext.", "ciphertext")
    ).toBe("Encryption converts data into ___.");
  });
});

describe("computeDuplicateMap", () => {
  it("flags confirmed same-page passage duplicates and suspected target_term duplicates on second occurrence", () => {
    const dupes = computeDuplicateMap([
      { id: "q1", target_term: "Ciphertext", source_id: "s1", source_page: 1, source_snippet: "Unique passage one two three" },
      { id: "q2", target_term: "ciphertext!", source_id: "s2", source_page: 3, source_snippet: "Different passage altogether here" },
      { id: "q3", target_term: "Access Control", source_id: "s1", source_page: 2, source_snippet: "Shared passage across two questions" },
      { id: "q4", target_term: "Authorization", source_id: "s1", source_page: 2, source_snippet: "Shared passage across two questions" },
      { id: "q5", target_term: "Firewall", source_id: "s1", source_page: 4, source_snippet: "Completely unique text here" },
    ]);
    expect(dupes.has("q1")).toBe(false);
    expect(dupes.get("q2")).toMatchObject({ severity: "suspected", matchId: "q1" });
    expect(dupes.has("q3")).toBe(false);
    expect(dupes.get("q4")).toMatchObject({ severity: "confirmed", matchId: "q3" });
    expect(dupes.has("q5")).toBe(false);
  });

  it("flags confirmed duplicates for exact same question_snippet on same source+page and identical stem+term", () => {
    const dupes = computeDuplicateMap([
      {
        id: "p1",
        target_term: "Hashing",
        source_id: "s1",
        source_page: 2,
        question_snippet: "Hashing maps arbitrary data to fixed-size digests.",
        question_text: "What process maps arbitrary data to fixed-size digests?",
      },
      {
        id: "p2",
        target_term: "Digest",
        source_id: "s1",
        source_page: 2,
        question_snippet: "Hashing maps arbitrary data to fixed-size digests.",
        question_text: "What output does hashing produce?",
      },
      {
        id: "p3",
        target_term: "Hashing",
        source_id: "s2",
        source_page: 5,
        question_snippet: "Another snippet entirely on another source.",
        question_text: "What process maps arbitrary data to fixed-size digests?",
      },
    ]);
    expect(dupes.has("p1")).toBe(false);
    expect(dupes.get("p2")).toMatchObject({ severity: "confirmed", matchId: "p1" });
    expect(dupes.get("p3")).toMatchObject({ severity: "confirmed", matchId: "p1" });
  });

  it("flags suspected duplicates for similar stems (>= 0.75 Dice bigram, min 20 chars)", () => {
    const dupes = computeDuplicateMap([
      {
        id: "s1",
        target_term: "Symmetric Encryption",
        source_id: "src1",
        source_page: 1,
        question_snippet: "First unique passage about symmetric keys.",
        question_text: "Which encryption method uses the same secret key for both encryption and decryption?",
      },
      {
        id: "s2",
        target_term: "Shared Key",
        source_id: "src2",
        source_page: 2,
        question_snippet: "Second unique passage about shared keys.",
        question_text: "Which encryption method uses the same secret key for encryption and decryption?",
      },
    ]);
    expect(dupes.has("s1")).toBe(false);
    expect(dupes.get("s2")).toMatchObject({ severity: "suspected", matchId: "s1" });
  });

  it("skips extension questions for suspected duplicate flagging (via definition_type or extensionIds)", () => {
    const dupes = computeDuplicateMap(
      [
        {
          id: "e1",
          target_term: "Ciphertext",
          source_id: "s1",
          source_page: 1,
          question_snippet: "Base definition of ciphertext in cryptography.",
          question_text: "What is the unreadable output of encryption called?",
        },
        {
          id: "e2",
          definition_type: "extension",
          target_term: "Ciphertext",
          source_id: "s2",
          source_page: 2,
          question_snippet: "Base definition of ciphertext in cryptography.",
          question_text: "What is the unreadable output of encryption called in TLS?",
        },
        {
          id: "e3",
          target_term: "Ciphertext",
          source_id: "s3",
          source_page: 3,
          question_snippet: "Another passage mentioning ciphertext usage.",
          question_text: "How is ciphertext transmitted safely over public networks?",
        },
      ],
      { extensionIds: new Set(["e3"]) }
    );
    expect(dupes.has("e1")).toBe(false);
    expect(dupes.has("e2")).toBe(false);
    expect(dupes.has("e3")).toBe(false);
  });

  it("excludes dismissedIds from duplicate detection", () => {
    const dupes = computeDuplicateMap(
      [
        { id: "d1", target_term: "Firewall", source_id: "s1", source_page: 1, source_snippet: "Shared passage across two questions" },
        { id: "d2", target_term: "Firewall", source_id: "s1", source_page: 1, source_snippet: "Shared passage across two questions" },
        { id: "d3", target_term: "Firewall", source_id: "s2", source_page: 2, source_snippet: "Different passage altogether here" },
      ],
      { dismissedIds: new Set(["d2"]) }
    );
    expect(dupes.has("d1")).toBe(false);
    expect(dupes.has("d2")).toBe(false);
    expect(dupes.get("d3")).toMatchObject({ severity: "suspected", matchId: "d1" });
  });
});

describe("validateQuestionForSave (B1/B3)", () => {
  it("rejects blank stems and MCQs without a selected non-empty answer", () => {
    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "mcq", question_text: "", choices: ["A", "B", "", ""] },
      answerKey: { correct_answer_index: 0 },
    }).ok).toBe(false);

    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "mcq", question_text: "What is X?", choices: ["A", "B", "", ""] },
      answerKey: { correct_answer_index: null },
    }).ok).toBe(false);

    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "mcq", question_text: "What is X?", choices: ["A", "B", "", ""] },
      answerKey: { correct_answer_index: 2 },
    }).ok).toBe(false);

    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "mcq", question_text: "What is X?", choices: ["A", "B", "", ""] },
      answerKey: { correct_answer_index: 1 },
    }).ok).toBe(true);
  });

  it("validates checkbox, true_false, and sentence variants", () => {
    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "checkbox", question_text: "Pick two", choices: ["A", "B", "C"] },
      answerKey: { correct_answer_indices: [0, 2] },
    }).ok).toBe(true);

    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "true_false", question_text: "Earth is round", choices: ["True", "False"] },
      answerKey: { correct_answer_index: 0 },
    }).ok).toBe(true);

    expect(validateQuestionForSave({
      defaultVariant: { variant_type: "sentence", question_text: "Name it", choices: [] },
      answerKey: { expected_text_answers: [] },
    }).ok).toBe(false);
  });
});
