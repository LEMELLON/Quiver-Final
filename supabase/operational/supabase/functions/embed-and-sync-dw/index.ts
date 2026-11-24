// Supabase Edge Function (Project 1 - Operational):
// 1. action="embed": Generates free 384-dim embeddings via built-in Supabase.ai.Session('gte-small').
//    action="embed_query": embeds one query string (<= 2000 chars) and returns the vector.
// 2. action="sync_dw": Streams anonymized attempts, AQG runs, and feature events to Project 2 (Warehouse).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

declare const Supabase: {
  ai: {
    Session: new (model: string) => {
      run(input: string, opts?: { mean_pool?: boolean; normalize?: boolean }): Promise<number[]>;
    };
  };
};

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const MAX_QUERY_CHARS = 2000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EMBED_LIMIT = 25; // free-tier 2s CPU budget

let session: InstanceType<typeof Supabase.ai.Session> | undefined;
const embedder = () => (session ??= new Supabase.ai.Session("gte-small"));

async function secretMatches(given: string | null, expected: string): Promise<boolean> {
  if (!given) return false;
  const [a, b] = await Promise.all([sha256Hex(given), sha256Hex(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // auth is Bearer JWT, not cookies
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dw-sync-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: corsHeaders });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  try {
    const { action, sourceId, text, limit: rawLimit = 10 } = await req.json();
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    if (action === "embed_query" || action === "embed") {
      // Caller-scoped client: source_chunks RLS limits read + update to owner/editor.
      const userClient = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_ANON_KEY") ?? "",
        { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } }
      );
      const { data: { user } } = await userClient.auth.getUser();
      if (!user) return json({ ok: false, error: "Unauthorized" }, 401);

      if (action === "embed_query") {
        if (typeof text !== "string" || !text.trim() || text.length > MAX_QUERY_CHARS) {
          return json(
            { ok: false, error: `text must be a non-empty string up to ${MAX_QUERY_CHARS} chars` },
            400
          );
        }
        const embedding = await embedder().run(text, { mean_pool: true, normalize: true });
        return json({ ok: true, embedding });
      }

      if (typeof sourceId !== "string" || !UUID_RE.test(sourceId)) {
        return json({ ok: false, error: "sourceId must be a UUID" }, 400);
      }
      const limit = Math.min(Math.max(Math.floor(Number(rawLimit)) || 10, 1), MAX_EMBED_LIMIT);
      const { data: chunks, error } = await userClient
        .from("source_chunks")
        .select("id, content")
        .eq("source_id", sourceId)
        .is("embedding", null)
        .limit(limit);
      if (error) throw error;

      let embedded = 0;
      for (const chunk of chunks ?? []) {
        const embedding = await embedder().run(chunk.content, { mean_pool: true, normalize: true });
        const { error: upErr } = await userClient
          .from("source_chunks")
          .update({ embedding })
          .eq("id", chunk.id);
        if (upErr) throw upErr;
        embedded++;
      }
      return json({ ok: true, embedded, remaining: embedded === limit });
    }

    if (action === "sync_dw") {
      const dwUrl = Deno.env.get("WAREHOUSE_INGEST_URL");
      const dwSecret = Deno.env.get("DW_SYNC_SHARED_SECRET");
      if (!dwSecret || !(await secretMatches(req.headers.get("x-dw-sync-secret"), dwSecret))) {
        return json({ ok: false, error: "Unauthorized" }, 401);
      }
      const salt = Deno.env.get("DW_ANON_SALT");
      if (!dwUrl || !salt) {
        return json({ ok: false, error: "Warehouse sync env vars not configured" }, 400);
      }

      const [{ data: attempts }, { data: aqgRuns }, { data: events }] = await Promise.all([
        supabase.from("question_attempts").select("*").is("dw_synced_at", null).limit(200),
        supabase.from("aqg_runs").select("*, question_nlp_variables(*)").is("dw_synced_at", null).limit(50),
        supabase.from("feature_event_outbox").select("*").is("dw_synced_at", null).limit(200),
      ]);

      const anonAttempts = await Promise.all(
        (attempts ?? []).map(async (a) => ({
          ...a,
          user_hash: await sha256Hex(`${salt}:${a.user_id}`),
          user_id: undefined,
        }))
      );
      const anonEvents = await Promise.all(
        (events ?? []).map(async (e) => ({
          ...e,
          user_hash: e.user_id ? await sha256Hex(`${salt}:${e.user_id}`) : "anon",
          user_id: undefined,
        }))
      );

      const res = await fetch(dwUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-dw-sync-secret": dwSecret,
        },
        body: JSON.stringify({ attempts: anonAttempts, aqgRuns: aqgRuns ?? [], events: anonEvents }),
      });
      if (!res.ok) throw new Error(`Warehouse ingest failed: ${res.status}`);

      const now = new Date().toISOString();
      if (attempts?.length) {
        await supabase.from("question_attempts").update({ dw_synced_at: now }).in("id", attempts.map((x) => x.id));
      }
      if (aqgRuns?.length) {
        await supabase.from("aqg_runs").update({ dw_synced_at: now }).in("id", aqgRuns.map((x) => x.id));
      }
      if (events?.length) {
        await supabase.from("feature_event_outbox").update({ dw_synced_at: now }).in("id", events.map((x) => x.id));
      }

      return json({
        ok: true,
        synced: { attempts: attempts?.length ?? 0, aqgRuns: aqgRuns?.length ?? 0, events: events?.length ?? 0 },
      });
    }

    return json({ ok: false, error: "Unknown action" }, 400);
  } catch (err) {
    console.error("embed-and-sync-dw failed:", err);
    return json({ ok: false, error: "Internal error" }, 500);
  }
});
