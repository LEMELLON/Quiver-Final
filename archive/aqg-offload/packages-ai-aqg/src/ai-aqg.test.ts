import { describe, expect, it, vi } from "vitest";
import {
  aqgRequestSchema, assignSense, assistRequestSchema, buildAssistMessages, parseAssist, blankInPlace, buildAqgMessages, buildDrafts, chatCompletion, parseJsonLoose, predicateStem,
  resolveProviders, stripThink, verifyContainment, type ProviderConfig,
} from "./index";

describe("blankInPlace / predicateStem", () => {
  it("blanks in place and keeps articles", () => {
    expect(blankInPlace("The Dog is white", "Dog")).toBe("The ___ is white");
    expect(blankInPlace("the dog is white", "DOG")).toBe("the ___ is white");
  });
  it("null when absent or partial word", () => {
    expect(blankInPlace("The Dog is white", "cat")).toBeNull();
    expect(blankInPlace("Dogma is old", "Dog")).toBeNull();
  });
  it("escapes regex chars, first occurrence only, multi-word", () => {
    expect(blankInPlace("Use C++ and C++ daily", "C++")).toBe("Use ___ and C++ daily");
    expect(blankInPlace("a.b is not axb", "a.b")).toBe("___ is not axb");
    expect(blankInPlace("The cell membrane is thin", "cell membrane")).toBe("The ___ is thin");
  });
  it("predicateStem", () => {
    expect(predicateStem("Mitochondria is the powerhouse of the cell.", "Mitochondria")).toBe("Powerhouse of the cell");
    expect(predicateStem("Atoms are tiny", "atoms")).toBe("Tiny");
    expect(predicateStem("A mitochondria is big", "Mitochondria")).toBeNull();
  });
});

describe("think / json", () => {
  it("strips think blocks", () => {
    expect(stripThink("<think>a\nb</think>hi<think>x</think> there")).toBe("hi there");
    expect(stripThink("<think>never closed {\"a\":1}")).toBe("");
  });
  it("parses fenced and think-wrapped JSON", () => {
    expect(parseJsonLoose('<think>hmm {x}</think>\n```json\n{"a":[1,2]}\n```')).toEqual({ a: [1, 2] });
    expect(parseJsonLoose('Sure! [{"a":1}] done')).toEqual([{ a: 1 }]);
    expect(() => parseJsonLoose("<think>oops")).toThrow();
  });
});

describe("verifyContainment", () => {
  const page = "Mitochondria is the powerhouse of the cell. It makes ATP through respiration in most eukaryotic cells.";
  it("exact and drifted", () => {
    expect(verifyContainment("powerhouse of the cell", page)).toBe("verified");
    expect(verifyContainment("  The  POWERHOUSE\nof the cell ", page)).toBe("verified");
  });
  it("fuzzy near-miss vs unrelated vs empty", () => {
    expect(verifyContainment("It makes ATP through respiration in most eukaryotic organisms", page)).toBe("verified");
    expect(verifyContainment("The ribosome synthesizes proteins from amino acids", page)).toBe("unverified");
    expect(verifyContainment("", page)).toBe("unclassified");
  });
});

describe("verifyContainment performance", () => {
  it("50k-char page stays fast on both exact and fuzzy-miss paths", () => {
    const page = Array.from({ length: 8000 }, (_, i) => `w${i % 997}`).join(" ");
    const t0 = Date.now();
    expect(verifyContainment("w3 w4 w5", page)).toBe("verified");
    expect(verifyContainment("zzz qqq xxx yyy www", page)).toBe("unverified");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("assignSense", () => {
  const fin = { id: "s1", sense_cluster_id: 1, canonical_definition: "A financial institution that accepts deposits and lends money" };
  it("splits river vs financial, merges paraphrase", () => {
    const r = assignSense([fin], "The sloping land beside a river");
    expect(r).toEqual({ newClusterId: 2 });
    expect(assignSense([fin], "A financial institution that accepts deposits")).toEqual({ senseId: "s1" });
    expect(assignSense([], "anything")).toEqual({ newClusterId: 1 });
  });
  it("holds 5 distinct senses", () => {
    const defs = ["sloping land beside river", "institution accepting deposits money", "row of switches buttons", "aircraft tilt turning maneuver", "storage reserve blood supply"];
    const ex: { id: string; sense_cluster_id: number; canonical_definition: string }[] = [];
    for (const d of defs) {
      const r = assignSense(ex, d);
      expect("newClusterId" in r).toBe(true);
      if ("newClusterId" in r) ex.push({ id: `s${r.newClusterId}`, sense_cluster_id: r.newClusterId, canonical_definition: d });
    }
    expect(ex.map((e) => e.sense_cluster_id)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("resolveProviders", () => {
  it("respects explicit provider regardless of key prefix", () => {
    const [c] = resolveProviders({}, { provider: "gemini", apiKey: "sk-looks-openai", model: "gemini-2.0-flash" });
    expect(c!.provider).toBe("gemini");
    expect(c!.baseUrl).toContain("generativelanguage");
    expect(resolveProviders({}, { provider: "deepseek", apiKey: "k" })[0]!.model).toBe("deepseek-chat");
  });
  it("custom-https SSRF guard", () => {
    const mk = (baseUrl: string) => () => resolveProviders({}, { provider: "custom-https", apiKey: "k", model: "m", baseUrl });
    for (const u of ["http://example.com/v1", "https://localhost/v1", "https://127.0.0.1/v1", "https://10.0.0.5/v1", "https://192.168.1.1/v1", "https://169.254.169.254/v1", "https://[::1]/v1", "https://172.16.0.1/v1"]) {
      expect(mk(u), u).toThrow();
    }
    expect(mk("https://llm.example.com/v1")()[0]!.baseUrl).toBe("https://llm.example.com/v1");
  });
  it("SSRF guard rejects decimal/hex/octal/mapped IP spellings and 0.0.0.0", () => {
    const mk = (baseUrl: string) => () => resolveProviders({}, { provider: "custom-https", apiKey: "k", model: "m", baseUrl });
    for (const u of ["https://2130706433/v1", "https://0x7f.0.0.1/v1", "https://0177.0.0.1/v1", "https://127.1/v1", "https://[::ffff:127.0.0.1]/v1", "https://0.0.0.0/v1", "https://100.64.0.1/v1", "https://foo.internal/v1", "https://localhost./v1", "https://foo.localhost./v1", "https://foo.internal./v1", "https://198.18.0.1/v1", "https://198.19.255.1/v1", "https://192.0.0.8/v1"]) {
      expect(mk(u), u).toThrow();
    }
  });
  it("env primary + fallback, skipping missing keys", () => {
    const env = { AI_API_KEY: "a", AI_DEFAULT_MODEL: "m", AI_FALLBACK_MODEL: "f:free" };
    expect(resolveProviders(env).map((c) => c.provider)).toEqual(["nvidia-nim"]);
    expect(resolveProviders({ ...env, AI_FALLBACK_API_KEY: "b" }).map((c) => c.provider)).toEqual(["nvidia-nim", "openrouter"]);
  });
});

describe("chatCompletion", () => {
  const cfgs: ProviderConfig[] = [
    { provider: "nvidia-nim", baseUrl: "https://a.test/v1", apiKey: "SECRET-A", model: "m" },
    { provider: "openrouter", baseUrl: "https://b.test/v1", apiKey: "SECRET-B", model: "m2" },
  ];
  const msgs = [{ role: "user" as const, content: "hi" }];
  it("falls back on 500", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }));
    const r = await chatCompletion(cfgs, msgs, f as unknown as typeof fetch);
    expect(r.content).toBe("ok");
    expect(r.provider.provider).toBe("openrouter");
    expect(f.mock.calls[0]![0]).toBe("https://a.test/v1/chat/completions");
  });
  it("treats 3xx as provider failure and passes redirect: manual", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }));
    const r = await chatCompletion(cfgs, msgs, f as unknown as typeof fetch);
    expect(r.provider.provider).toBe("openrouter");
    for (const c of f.mock.calls) expect((c[1] as RequestInit).redirect).toBe("manual");
  });
  it("aggregated error never leaks keys", async () => {
    const f = vi.fn().mockRejectedValue(new Error("network down SECRET-A SECRET-B"));
    const err = await chatCompletion(cfgs, msgs, f as unknown as typeof fetch).catch((e: Error) => e);
    expect((err as Error).message).toContain("all providers failed");
    expect((err as Error).message).not.toMatch(/SECRET/);
  });
});

describe("buildDrafts", () => {
  const text = "The Dog is white. Mitochondria is the powerhouse of the cell.";
  const pages = [{ pageNo: 1, text }];
  const good = (o = {}) => ({
    target_term: "Dog", definition: "a pet", source_page: 1, source_snippet: "The Dog is white.", question_snippet: "q", answer_snippet: "a",
    distractors: ["Cat", "dog", "Bird", "Fish", "Cow"], nlp: { salience_score: 3 }, ...o,
  });
  it("is deterministic, dedupes and verifies", () => {
    const a = buildDrafts([good()], pages, "seed-1");
    const b = buildDrafts([good()], pages, "seed-1");
    expect(a).toEqual(b);
    const d = a[0]!;
    expect(d.stem).toBe("The ___ is white.");
    expect(d.stemStyle).toBe("blank");
    expect(d.verification).toBe("verified");
    expect(d.choices).toHaveLength(4);
    expect(d.choices[d.correctIndex]).toBe("Dog");
    expect(d.choices.filter((c) => c.toLowerCase() === "dog")).toHaveLength(1);
    expect(d.item.nlp.salience_score).toBe(1);
  });
  it("different seeds can reorder", () => {
    const orders = new Set(["a", "b", "c", "d", "e", "f"].map((s) => buildDrafts([good()], pages, s)[0]!.choices.join()));
    expect(orders.size).toBeGreaterThan(1);
  });
  it("drops invalid items and unstemmable ones", () => {
    const out = buildDrafts({ items: [good({ distractors: ["x"] }), good({ target_term: "" }), good({ source_snippet: "Nothing here" }), "junk", good()] }, pages, "s");
    expect(out).toHaveLength(1);
  });
  it("always uses blank stems when the term is present", () => {
    const d = buildDrafts([good({ target_term: "Mitochondria", source_snippet: "Mitochondria is the powerhouse of the cell." })], pages, "s")[0]!;
    expect(d.stemStyle).toBe("blank");
  });
  it("prompt carries context and version", () => {
    const m = buildAqgMessages({ count: 3, context: [{ pageNo: 2, text: "abc" }] });
    expect(m[1]!.content).toContain("[Page 2]");
  });
});

describe("request schemas + assist", () => {
  const U = "00000000-0000-4000-8000-000000000001";
  const base = { quizId: U, sourceId: U, count: 5 };
  it("aqgRequestSchema", () => {
    expect(aqgRequestSchema.safeParse(base).success).toBe(true);
    expect(aqgRequestSchema.safeParse({ ...base, count: "5" }).success).toBe(false);
    expect(aqgRequestSchema.safeParse({ ...base, count: 21 }).success).toBe(false);
    expect(aqgRequestSchema.safeParse({ ...base, byok: null }).success).toBe(false);
    expect(aqgRequestSchema.safeParse({ ...base, byok: { provider: "openai", apiKey: "k" } }).success).toBe(false);
    expect(aqgRequestSchema.parse({ ...base, admin: true })).not.toHaveProperty("admin");
  });
  it("assistRequestSchema", () => {
    const questionId = "11111111-1111-4111-8111-111111111111";
    expect(assistRequestSchema.safeParse({ questionId, kind: "scenario", stem: "s", answer: "a" }).success).toBe(true);
    expect(assistRequestSchema.safeParse({ kind: "scenario", stem: "s", answer: "a" }).success).toBe(false);
    expect(assistRequestSchema.safeParse({ questionId: "nope", kind: "scenario", stem: "s", answer: "a" }).success).toBe(false);
    expect(assistRequestSchema.safeParse({ questionId, kind: "x", stem: "s", answer: "a" }).success).toBe(false);
    expect(assistRequestSchema.safeParse({ questionId, kind: "scenario", stem: "s", answer: "a", byok: { provider: "openai", apiKey: "k" } }).success).toBe(false);
  });
  it("parseAssist", () => {
    const out = parseAssist("distractors", '<think>hm</think>```json\n{"distractors":["Cat","cat","Dog","Bird","Fish"]}\n```', "Dog");
    expect(out).toEqual({ distractors: ["Cat", "Bird", "Fish"] });
    expect(parseAssist("scenario", ' {"scenario":" A vet. "} ')).toEqual({ scenario: "A vet." });
    expect(parseAssist("scenario", "nope")).toBeNull();
    expect(parseAssist("distractors", '{"scenario":"x"}')).toBeNull();
    expect(buildAssistMessages({ kind: "scenario", stem: "s", answer: "a" })).toHaveLength(2);
  });
});

import { buildDiagramMessages, diagramRequestSchema, parseMermaid, rankFigures } from "./index";

describe("rankFigures", () => {
  const pages = [{ pageNo: 1, text: "Mitochondria make ATP" }, { pageNo: 2, text: "Ribosomes" }, { pageNo: 3, text: "nothing" }];
  it("weights caption 2x, ties by page then id, drops zero, limits", () => {
    const figs = [
      { id: "z", page_no: 2, caption: "ribosomes" },
      { id: "b", page_no: 1, caption: null },
      { id: "a", page_no: 1, caption: null },
      { id: "c", page_no: 1, caption: "Mitochondria" },
      { id: "n", page_no: 3, caption: "blank" },
    ];
    expect(rankFigures(figs, pages, ["mitochondria", "RIBOSOMES"])).toEqual(["c", "z", "a", "b"]);
    expect(rankFigures(figs, pages, ["mitochondria", "ribosomes"], 2)).toEqual(["c", "z"]);
  });
});

describe("diagram", () => {
  const pages = [{ pageNo: 1, text: "The Cell contains a Nucleus and Mitochondria." }];
  const wrap = (m: string) => JSON.stringify({ mermaid: m });
  it("keeps grounded diagram", () => {
    const r = parseMermaid(wrap('flowchart TD\nA["Cell"] --> B["Nucleus"]\nA --> C["Mitochondria"]'), pages);
    expect(r).toMatchObject({ kept: 3, dropped: 0 });
  });
  it("drops ungrounded node and its edges", () => {
    const r = parseMermaid(wrap('flowchart TD\nA["Cell"] --> B["Nucleus"]\nA --> C["Spaceship"]\nC --> B'), pages)!;
    expect(r.mermaid).not.toContain("Spaceship");
    expect(r.mermaid).not.toContain("C -->");
    expect(r).toMatchObject({ kept: 2, dropped: 1 });
  });
  it("strips click and init lines", () => {
    const r = parseMermaid(wrap('flowchart LR\n%%{init: {"x":1}}%%\nA["Cell"] --> B["Nucleus"]\nclick A href "http://x"\nstyle A fill:#f00'), pages)!;
    expect(r.mermaid).toBe('flowchart LR\nA["Cell"] --> B["Nucleus"]');
  });
  it("keeps labels containing banned substrings, drops real directives", () => {
    const p = [{ pageNo: 1, text: "recall x and lifestyle and Cell" }];
    const keep = parseMermaid(wrap('flowchart TD\nA["recall x"] --> B["lifestyle"]'), p);
    expect(keep).toMatchObject({ kept: 2, dropped: 0 });
    for (const bad of ['A@{ img: "https://x" }', "A:::cls", 'CLICK A href "javascript:x"', "click A call fn()", "classDef x fill:#f00"]) {
      const r = parseMermaid(wrap(`flowchart TD\nA["Cell"] --> B["Nucleus"]\n${bad}`), pages)!;
      expect(r.mermaid).toBe('flowchart TD\nA["Cell"] --> B["Nucleus"]');
    }
  });
  it("rejects bad header, too few nodes, junk", () => {
    expect(parseMermaid(wrap('sequenceDiagram\nA->>B: hi'), pages)).toBeNull();
    expect(parseMermaid(wrap('flowchart TD\nA["Cell"]'), pages)).toBeNull();
    expect(parseMermaid("nope", pages)).toBeNull();
  });
  it("handles think-wrapped and fenced output", () => {
    const out = '<think>hmm</think>```json\n' + wrap('graph TD\nA["Cell"] --> B["Nucleus"]') + "\n```";
    expect(parseMermaid(out, pages)?.kept).toBe(2);
  });
  it("verifies labels via normalization (case and whitespace differ from source)", () => {
    const r = parseMermaid(wrap('flowchart TD\nA["the   CELL"] --> B["  nUcLeUs "]'), pages);
    expect(r).toMatchObject({ kept: 2, dropped: 0 });
  });
  it("schema + messages", () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    expect(diagramRequestSchema.safeParse({ reviewerId: id, sourceId: id }).success).toBe(true);
    expect(diagramRequestSchema.safeParse({ reviewerId: id, sourceId: id, byok: { provider: "openai", apiKey: "k" } }).success).toBe(false);
    expect(buildDiagramMessages({ focus: "f", context: pages })[1]!.content).toContain("[Page 1]");
  });
});
