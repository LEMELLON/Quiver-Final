import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module
import { extractNlCandidates } from "./nl-aqg.js";

describe("extractNlCandidates", () => {
  it("extracts grounded definition, causal, role, and enumeration candidates", () => {
    const pages = [
      {
        page_no: 4,
        extracted_text: [
          "Database works as part of a network of services.",
          "Encryption converts plaintext data into unreadable ciphertext.",
          "Access control prevents unauthorized users from reading sensitive records.",
          "Types of database control measures",
          "- Access control",
          "- Inference control",
          "- Flow control",
          "- Encryption",
          "Copyright © 2016 Ramez Elmasri",
          "Slide 30 - 4",
        ].join("\n"),
      },
    ];

    const candidates = extractNlCandidates(pages);
    expect(candidates.length).toBeGreaterThanOrEqual(4);

    const enc = candidates.find((c) => c.target_term === "Encryption");
    expect(enc?.indicator).toBe("definition");
    expect(enc?.correct_answer).toBe("unreadable ciphertext");
    expect(enc?.draft_stem).toContain("___");

    const list = candidates.find((c) => c.indicator === "enumeration");
    expect(list?.correct_answer).toBe("Access control");
    expect(list?.peer_terms).toContain("Inference control");
  });
});
