import { z } from "zod";

// ---------- providers ----------

export const PROVIDER_IDS = ["nvidia-nim", "openrouter", "deepseek", "gemini", "openai", "custom-https"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export type ProviderConfig = { provider: ProviderId; baseUrl: string; apiKey: string; model: string };
export type Byok = { provider: ProviderId; apiKey: string; model?: string; baseUrl?: string };

const BASE_URLS: Record<Exclude<ProviderId, "custom-https">, string> = {
  "nvidia-nim": "https://integrate.api.nvidia.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  deepseek: "https://api.deepseek.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  openai: "https://api.openai.com/v1",
};

function assertPublicHttps(raw: string | undefined): string {
  if (!raw) throw new Error("custom-https requires baseUrl");
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("custom-https baseUrl is not a valid URL");
  }
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.\d+$/);
  const [a, b, c] = v4 ? [Number(v4[1]), Number(v4[2]), Number(v4[3])] : [-1, -1, -1];
  const privateV4 =
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0 && c === 0);
  // shortcut: no DNS-rebinding protection (hostnames resolving to private IPs pass) and all IPv6 literals are rejected; resolve+pin the IP at the edge function if this goes public.
  if (u.protocol !== "https:" || privateV4 || h.startsWith("[") || h === "localhost" || /\.(localhost|local|internal)$/.test(h)) {
    throw new Error("custom-https baseUrl must be a public https URL");
  }
  return raw.replace(/\/+$/, "");
}

export function resolveProviders(env: Record<string, string | undefined>, byok?: Byok): ProviderConfig[] {
  if (byok) {
    const baseUrl = byok.provider === "custom-https" ? assertPublicHttps(byok.baseUrl) : BASE_URLS[byok.provider];
    const model = byok.model ?? (byok.provider === "deepseek" ? "deepseek-chat" : env.AI_DEFAULT_MODEL);
    if (!model) throw new Error(`BYOK provider ${byok.provider} requires a model`);
    return [{ provider: byok.provider, baseUrl, apiKey: byok.apiKey, model }];
  }
  const out: ProviderConfig[] = [];
  const provider = (env.AI_PROVIDER_DEFAULT ?? "nvidia-nim") as ProviderId;
  const primary = { provider, baseUrl: env.AI_BASE_URL ?? (provider === "custom-https" ? undefined : BASE_URLS[provider]), apiKey: env.AI_API_KEY, model: env.AI_DEFAULT_MODEL };
  const fallback = { provider: "openrouter" as const, baseUrl: env.AI_FALLBACK_BASE_URL ?? BASE_URLS.openrouter, apiKey: env.AI_FALLBACK_API_KEY, model: env.AI_FALLBACK_MODEL };
  for (const c of [primary, fallback]) {
    if (c.apiKey && c.baseUrl && c.model) out.push({ provider: c.provider, baseUrl: c.baseUrl.replace(/\/+$/, ""), apiKey: c.apiKey, model: c.model });
  }
  return out;
}

// ---------- LLM output parsing ----------

export function stripThink(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/<think>[\s\S]*$/, "") // unclosed
    .replace(/^[\s\S]*?<\/think>/, "") // closing tag without opener
    .trim();
}

export function parseJsonLoose(text: string): unknown {
  let s = stripThink(text);
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1]!;
  const open = s.search(/[{[]/);
  if (open < 0) throw new Error("no JSON found in model output");
  const close = s.lastIndexOf(s[open] === "{" ? "}" : "]");
  if (close < open) throw new Error("unterminated JSON in model output");
  return JSON.parse(s.slice(open, close + 1));
}

export type ChatMessage = { role: "system" | "user"; content: string };

export async function chatCompletion(
  cfgs: ProviderConfig[],
  messages: ChatMessage[],
  fetchFn: typeof fetch
): Promise<{ content: string; provider: ProviderConfig; latencyMs: number }> {
  const errors: string[] = [];
  for (const cfg of cfgs) {
    const t0 = Date.now();
    try {
      const res = await fetchFn(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model: cfg.model, messages, temperature: 0.2 }),
        signal: AbortSignal.timeout(60_000),
        redirect: "manual", // a 3xx could bounce the bearer key to an internal host
      });
      if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new Error(`redirect ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const content = ((await res.json()) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("malformed completion response");
      return { content, provider: cfg, latencyMs: Date.now() - t0 };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${cfg.provider}: ${cfgs.reduce((m, c) => m.split(c.apiKey).join("***"), msg)}`);
    }
  }
  throw new Error(`all providers failed (${errors.join("; ") || "none configured"})`);
}

// ---------- verification ----------

export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export type Verification = "verified" | "unverified" | "unclassified";

const tokens = (s: string) => normalizeText(s).match(/[\p{L}\p{N}]+/gu) ?? [];

function dice(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return (2 * inter) / (a.size + b.size);
}

export function verifyContainment(snippet: string, pageText: string): Verification {
  if (!snippet.trim()) return "unclassified";
  if (normalizeText(pageText).includes(normalizeText(snippet))) return "verified";
  const sn = tokens(snippet);
  if (!sn.length) return "unverified";
  const want = new Set(sn);
  const pt = tokens(pageText);
  for (let i = 0; i === 0 || i + sn.length <= pt.length; i++) {
    if (dice(want, new Set(pt.slice(i, i + sn.length))) >= 0.85) return "verified";
  }
  return "unverified";
}

// ---------- cloze / stems ----------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

/** In-place blank of the first whole-word occurrence; everything else byte-identical (articles kept). */
export function blankInPlace(sentence: string, term: string): string | null {
  if (!term.trim()) return null;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(term.trim())}(?![\\p{L}\\p{N}_])`, "iu");
  return re.test(sentence) ? sentence.replace(re, "___") : null;
}

export function predicateStem(sentence: string, term: string): string | null {
  if (!term.trim()) return null;
  const re = new RegExp(`^\\s*${escapeRe(term.trim())}\\s+(?:is|are|was|were|refers to|means)\\s+(?:(?:a|an|the)\\s+)?(.+?)\\s*$`, "iu");
  const rest = sentence.match(re)?.[1]?.replace(/[.\s]+$/, "");
  return rest ? rest[0]!.toUpperCase() + rest.slice(1) : null;
}

// ---------- schemas ----------

const nullableStr = z.string().nullable().default(null);

export const nlpVariablesSchema = z.object({
  subject_phrase: nullableStr,
  verb_predicate: nullableStr,
  object_complement: nullableStr,
  modifiers: z.array(z.string()).default([]),
  discourse_relation: nullableStr,
  entity_type: nullableStr,
  salience_score: z.number().transform((n) => Math.min(1, Math.max(0, n))),
});

export const generatedItemSchema = z.object({
  target_term: z.string().min(1),
  definition: z.string().min(1),
  source_page: z.number().int().min(1),
  source_snippet: z.string(),
  question_snippet: z.string(),
  answer_snippet: z.string(),
  distractors: z.array(z.string()).min(3).transform((d) => d.slice(0, 6)),
  nlp: nlpVariablesSchema,
});
export type GeneratedItem = z.infer<typeof generatedItemSchema>;

// ---------- polysemy ----------

const STOP = new Set("a an the of to in on at by for and or is are was were be been as that this it its with from which who whom into than then also".split(" "));
const defTokens = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((t) => !STOP.has(t)));

export function assignSense(
  existing: { id: string; sense_cluster_id: number; canonical_definition: string }[],
  definition: string,
  threshold = 0.35
): { senseId: string } | { newClusterId: number } {
  const d = defTokens(definition);
  let best: { id: string; score: number } | null = null;
  for (const e of existing) {
    const t = defTokens(e.canonical_definition);
    const union = new Set([...d, ...t]).size;
    const score = union ? [...d].filter((x) => t.has(x)).length / union : 0;
    if (!best || score > best.score) best = { id: e.id, score };
  }
  if (best && best.score >= threshold) return { senseId: best.id };
  return { newClusterId: Math.max(0, ...existing.map((e) => e.sense_cluster_id)) + 1 };
}

// ---------- prompt + drafts ----------

export const PROMPT_TEMPLATE_VERSION = "aqg-v1";

export function buildAqgMessages(input: { topic?: string; count: number; context: { pageNo: number; text: string }[] }): ChatMessage[] {
  const system = [
    "You write quiz questions strictly from the provided source pages.",
    "Use ONLY the provided context. Do not use outside or web knowledge. If the context does not support an item, omit it.",
    "source_snippet, question_snippet and answer_snippet MUST be copied verbatim (exact characters) from the cited page.",
    "source_snippet is one full sentence from the page that contains target_term exactly as written.",
    'Reply with JSON only: {"items":[{"target_term","definition","source_page","source_snippet","question_snippet","answer_snippet","distractors":[3-6 plausible wrong terms],"nlp":{"subject_phrase","verb_predicate","object_complement","modifiers":[],"discourse_relation","entity_type","salience_score":0..1}}]}',
  ].join("\n");
  const ctx = input.context.map((p) => `[Page ${p.pageNo}]\n${p.text}`).join("\n\n");
  const user = `${input.topic ? `Topic: ${input.topic}\n` : ""}Generate up to ${input.count} items.\n\nContext:\n${ctx}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export type DraftQuestion = {
  item: GeneratedItem;
  verification: Verification;
  stem: string;
  stemStyle: "blank";
  choices: string[];
  correctIndex: number;
};

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** mulberry32 seeded by FNV-1a(seed) -> deterministic Fisher-Yates. */
function shuffle<T>(arr: T[], seed: string): T[] {
  let a = fnv1a(seed);
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function buildDrafts(items: unknown, pages: { pageNo: number; text: string }[], seed: string): DraftQuestion[] {
  const list = Array.isArray(items) ? items : ((items as { items?: unknown } | null)?.items ?? []);
  const drafts: DraftQuestion[] = [];
  if (!Array.isArray(list)) return drafts;
  list.forEach((raw, idx) => {
    const parsed = generatedItemSchema.safeParse(raw);
    if (!parsed.success) return;
    const item = parsed.data;
    const stem = blankInPlace(item.source_snippet, item.target_term);
    if (stem === null) return;
    const answer = item.target_term;
    const seen = new Set([answer.toLowerCase()]);
    const distractors = item.distractors.filter((d) => {
      const k = d.trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 3);
    if (distractors.length < 3) return;
    const page = pages.find((p) => p.pageNo === item.source_page);
    const choices = shuffle([answer, ...distractors], `${seed}:${idx}`);
    drafts.push({
      item,
      verification: page ? verifyContainment(item.source_snippet, page.text) : "unverified",
      stem,
      stemStyle: "blank",
      choices,
      correctIndex: choices.indexOf(answer),
    });
  });
  return drafts;
}

// ---------- request schemas + assist ----------

const byokSchema = z.object({ provider: z.enum(PROVIDER_IDS), model: z.string().max(100).optional(), baseUrl: z.string().max(300).optional() }).strict();

export const aqgRequestSchema = z.object({
  quizId: z.uuid(),
  sourceId: z.uuid(),
  topic: z.string().max(200).optional(),
  count: z.int().min(1).max(20),
  sectionId: z.uuid().optional(),
  byok: byokSchema.optional(),
});
export type AqgRequest = z.infer<typeof aqgRequestSchema>;

export const assistRequestSchema = z.object({
  questionId: z.uuid(),
  kind: z.enum(["distractors", "scenario"]),
  stem: z.string().min(1).max(1000),
  answer: z.string().min(1).max(300),
  context: z.string().max(4000).optional(),
  byok: byokSchema.optional(),
});

export function buildAssistMessages(input: { kind: "distractors" | "scenario"; stem: string; answer: string; context?: string }): ChatMessage[] {
  const task =
    input.kind === "distractors"
      ? 'Write 3 plausible but wrong answer options for the question. Never equal to the correct answer. Reply with JSON only: {"distractors": string[]}'
      : 'Write a short real-world situation whose correct answer is the given answer, without naming the answer. Reply with JSON only: {"scenario": string}';
  return [
    { role: "system", content: `You help write quiz questions. Ground everything in the provided source context; do not use outside knowledge.\n${task}` },
    { role: "user", content: `Question: ${input.stem}\nCorrect answer: ${input.answer}${input.context ? `\n\nSource context:\n${input.context}` : ""}` },
  ];
}

export function parseAssist(kind: "distractors" | "scenario", content: string, answer?: string): { distractors: string[] } | { scenario: string } | null {
  let raw: unknown;
  try {
    raw = parseJsonLoose(content);
  } catch {
    return null;
  }
  if (kind === "scenario") {
    const r = z.object({ scenario: z.string().trim().min(1) }).safeParse(raw);
    return r.success ? { scenario: r.data.scenario.slice(0, 1000) } : null;
  }
  const r = z.object({ distractors: z.array(z.string()) }).safeParse(raw);
  if (!r.success) return null;
  const seen = new Set([answer?.trim().toLowerCase()]);
  const distractors = r.data.distractors.map((d) => d.trim()).filter((d) => d && !seen.has(d.toLowerCase()) && seen.add(d.toLowerCase())).slice(0, 3);
  return distractors.length ? { distractors } : null;
}

// ---------- FF3 diagram assistant ----------

/** Deterministic figure ranking: normalized term hits in caption (2x) + page text (1x). */
export function rankFigures(
  figures: { id: string; page_no: number; caption: string | null }[],
  pages: { pageNo: number; text: string }[],
  terms: string[],
  limit = 6
): string[] {
  const ts = [...new Set(terms.map(normalizeText).filter(Boolean))];
  const pageText = new Map(pages.map((p) => [p.pageNo, normalizeText(p.text)]));
  return figures
    .map((f) => {
      const cap = normalizeText(f.caption ?? "");
      const page = pageText.get(f.page_no) ?? "";
      return { f, score: ts.reduce((s, t) => s + (cap.includes(t) ? 2 : 0) + (page.includes(t) ? 1 : 0), 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.f.page_no - b.f.page_no || (a.f.id < b.f.id ? -1 : a.f.id > b.f.id ? 1 : 0))
    .slice(0, limit)
    .map((x) => x.f.id);
}

export const diagramRequestSchema = z.object({
  reviewerId: z.uuid(),
  sourceId: z.uuid(),
  focus: z.string().max(200).optional(),
  byok: byokSchema.optional(),
});

export function buildDiagramMessages(input: { focus?: string; context: { pageNo: number; text: string }[] }): ChatMessage[] {
  const ctx = input.context.map((p) => `[Page ${p.pageNo}]\n${p.text}`).join("\n\n");
  return [
    {
      role: "system",
      content:
        'You draw concise concept maps from source material. Reply with JSON only: {"mermaid": "<flowchart TD ...>"}. ' +
        'Use at most 15 nodes. Use ONLY terms that appear verbatim in the context for node labels, written as id["label"]. ' +
        "Connect nodes with plain --> edges. No styling, no click, no links, no HTML, no init directives.",
    },
    { role: "user", content: `${input.focus ? `Focus: ${input.focus}\n\n` : ""}Context:\n${ctx}` },
  ];
}

const DIAGRAM_HEADER = /^(?:(?:flowchart|graph)\s+(?:TD|LR|TB|RL|BT)|mindmap)\s*;?$/;
const DIAGRAM_BANNED = /\b(?:click|href|call|style|classDef)\b|%%|<|@\{|:::|javascript:|^\s*(?:subgraph|end|direction)\b/i;
const NODE_LABEL = /([A-Za-z_]\w*)\s*(?:\[\s*"([^"]*)"\s*\]|\(\s*"([^"]*)"\s*\)|\[([^\]"]*)\]|\(([^)"]*)\))/g;

export function parseMermaid(
  content: string,
  pages: { pageNo: number; text: string }[]
): { mermaid: string; kept: number; dropped: number } | null {
  let raw: unknown;
  try {
    raw = parseJsonLoose(content);
  } catch {
    return null;
  }
  const r = z.object({ mermaid: z.string() }).safeParse(raw);
  if (!r.success) return null;
  const [header, ...body] = r.data.mermaid.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  if (!header || !DIAGRAM_HEADER.test(header.trim())) return null;

  const allText = pages.map((p) => p.text).join("\n");
  const lines = body.filter((l) => !DIAGRAM_BANNED.test(l));
  const labels = new Map<string, string>();
  for (const l of lines) for (const m of l.matchAll(NODE_LABEL)) labels.set(m[1]!, (m[2] ?? m[3] ?? m[4] ?? m[5])!.trim());

  const ok = (id: string) => verifyContainment(labels.get(id) ?? id, allText) === "verified";
  const kept = new Set<string>();
  const dropped = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    // strip labels and |edge text| so only node ids remain
    const ids = l.replace(NODE_LABEL, "$1").replace(/\|[^|]*\|/g, " ").match(/[A-Za-z_]\w*/g) ?? [];
    const bad = ids.filter((id) => !ok(id));
    if (bad.length) {
      bad.forEach((id) => dropped.add(id));
      continue;
    }
    ids.forEach((id) => kept.add(id));
    out.push(l);
  }
  if (kept.size < 2) return null;
  return { mermaid: [header.trim(), ...out].join("\n").slice(0, 4000), kept: kept.size, dropped: dropped.size };
}
