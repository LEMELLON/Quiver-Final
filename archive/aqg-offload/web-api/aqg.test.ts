import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain JS module
import { providerErrorMessage, resolveAi } from "./_ai.js";

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }) } }),
}));

describe("resolveAi", () => {
  const env = { AI_BASE_URL: "https://openrouter.ai/api/v1/", AI_API_KEY: "srv", AI_DEFAULT_MODEL: "openrouter/free" };

  it("server key uses AI_BASE_URL without trailing slash", () => {
    const ai = resolveAi(env, {});
    expect(`${ai.baseUrl}/chat/completions`).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(ai.apiKey).toBe("srv");
  });

  it("BYOK goes to the explicitly selected provider, not AI_BASE_URL", () => {
    const ai = resolveAi(env, { byokKey: "sk-whatever", provider: "gemini", model: "gemini-2.0-flash" });
    expect(ai.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(ai.modelId).toBe("gemini-2.0-flash");
  });

  it("BYOK without a provider is rejected (never guessed from sk-)", () => {
    expect(() => resolveAi(env, { byokKey: "sk-or-v1-abc" })).toThrow(/provider/i);
  });

  it("BYOK uses provider default model when model is omitted", () => {
    expect(resolveAi(env, { byokKey: "AIza-test", provider: "gemini" }).modelId).toBe("gemini-2.0-flash");
    expect(resolveAi(env, { byokKey: "sk-test", provider: "openai" }).modelId).toBe("gpt-4o-mini");
  });

  it("rejects prototype-key providers", () => {
    expect(() => resolveAi(env, { byokKey: "k", provider: "constructor" })).toThrow(/provider/i);
    expect(() => resolveAi(env, { provider: "toString" })).toThrow(/provider/i);
  });

  it("server key ignores the request model", () => {
    expect(resolveAi(env, { model: "expensive/model" }).modelId).toBe("openrouter/free");
  });

  it("error message names the provider host", () => {
    const ai = resolveAi(env, {});
    expect(providerErrorMessage(ai, 400, { error: { message: "nope" } })).toBe("AI provider openrouter.ai error: nope");
  });
});

describe("aqg handler validation", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function call(body: Record<string, unknown>) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://x");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    // @ts-expect-error plain JS module
    const { default: handler } = await import("./aqg.js");
    let status = 0;
    let json: unknown;
    const res = { setHeader() {}, status(c: number) { status = c; return this; }, json(j: unknown) { json = j; return this; } };
    await handler({ method: "POST", headers: { authorization: "Bearer t" }, body }, res);
    return { status, json };
  }

  it("rejects provider 'constructor' with 400", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const r = await call({ quizId: id, sourceId: id, provider: "constructor" });
    expect(r.status).toBe(400);
  });

  it("rejects a missing sourceId with 400", async () => {
    const r = await call({ quizId: "11111111-1111-4111-8111-111111111111", query: "x" });
    expect(r.status).toBe(400);
    expect(r.json).toEqual({ error: "Valid quizId and sourceId UUIDs are required" });
  });

  it("rejects invalid mode with 400", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const r = await call({ quizId: id, sourceId: id, mode: "bad_mode" });
    expect(r.status).toBe(400);
  });
});

describe("aqg-assist handler validation", () => {
  afterEach(() => vi.unstubAllEnvs());

  async function callAssist(body: Record<string, unknown>) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://x");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    // @ts-expect-error plain JS module
    const { default: handler } = await import("./aqg-assist.js");
    let status = 0;
    let json: unknown;
    const res = { setHeader() {}, status(c: number) { status = c; return this; }, json(j: unknown) { json = j; return this; } };
    await handler({ method: "POST", headers: { authorization: "Bearer t" }, body }, res);
    return { status, json };
  }

  it("rejects invalid action with 400", async () => {
    const r = await callAssist({ action: "unknown" });
    expect(r.status).toBe(400);
  });

  it("rejects BYOK without provider on aqg-assist (400)", async () => {
    const r = await callAssist({ action: "variant", byok: "sk-test-123" });
    expect(r.status).toBe(400);
  });

  it("requires snippet for from_snippet (400)", async () => {
    vi.stubEnv("AI_API_KEY", "srv-key");
    const r = await callAssist({ action: "from_snippet", snippet: "   " });
    expect(r.status).toBe(400);
  });
});
