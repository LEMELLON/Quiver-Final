// Supabase Edge Function (Project 1 - Operational):
// 1. action="embed": Generates free 384-dim embeddings via built-in Supabase.ai.Session('gte-small').
//    action="embed_query": embeds one query string (<= 2000 chars) and returns the vector.
// 2. action="sync_dw": Streams anonymized attempts, events, subject titles and AQG metrics to Project 2 (Warehouse).
//    Payload shape = `dwIngestSchema` in packages/db/src/schemas.ts.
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

// Normalized Levenshtein distance (0..1); strings capped at 500 chars to bound CPU.
function editDistance(a: string, b: string): number {
  a = a.slice(0, 500);
  b = b.slice(0, 500);
  const max = Math.max(a.length, b.length);
  if (!max) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] / max;
}

// --- Row normalizers: shape every row to dwIngestSchema so one bad row can never poison a batch. ---
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const iso = (v: unknown) => {
  const d = v == null ? null : new Date(v as string);
  return d && !Number.isNaN(+d) ? d.toISOString() : null;
};
const int = (v: unknown, min: number, max = Infinity) => {
  if (v == null) return null;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : null;
};
const unit = (v: unknown) => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : null;
};
const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const uuidOrNull = (v: unknown) => (isUuid(v) ? v : null);

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function normalizeAttempt(a: Row, userHash: string) {
  const occurred_at = iso(a.attempted_at);
  if (!isUuid(a.id) || !occurred_at) return null;
  return {
    id: a.id,
    user_hash: userHash,
    subject_id: uuidOrNull(a.questions?.quizzes?.subject_id),
    quiz_id: uuidOrNull(a.questions?.quiz_id),
    question_id: uuidOrNull(a.question_id),
    mode: str(a.mode, 20),
    tier: int(a.tier, 1, 3),
    is_correct: Boolean(a.is_correct),
    is_skipped: Boolean(a.is_skipped),
    time_ms: int(a.time_ms, 0),
    occurred_at,
  };
}

function normalizeEvent(e: Row, userHash: string) {
  const occurred_at = iso(e.created_at);
  if (!isUuid(e.id) || !occurred_at) return null;
  const obj = e.payload && typeof e.payload === "object" && !Array.isArray(e.payload) ? e.payload : {};
  return {
    id: e.id,
    user_hash: userHash,
    subject_id: uuidOrNull(e.subject_id),
    event_name: str(e.event_name, 60),
    route: e.route == null ? null : str(e.route, 200),
    payload: JSON.stringify(obj).length <= 2048 ? obj : { truncated: true },
    occurred_at,
  };
}

function normalizeAqgRun(r: Row, nlpJson: unknown[], editDist: number | null, accuracy: number | null, acceptedQs: number) {
  const created_at = iso(r.created_at);
  if (!isUuid(r.id) || !created_at) return null;
  const generated_count = int(r.generated_count, 0) ?? 0;
  return {
    aqg_run_id: r.id,
    generation_version: str(r.generation_version, 200),
    provider: str(r.provider, 40),
    model_id: str(r.model_id, 120),
    prompt_template_version: str(r.prompt_template_version, 40),
    context_excerpt: r.raw_context_excerpt == null ? null : str(r.raw_context_excerpt, 2000),
    nlp_variables_json: nlpJson,
    generated_count,
    verified_count: int(r.verified_count, 0) ?? 0,
    avg_teacher_edit_distance: unit(editDist),
    acceptance_rate: generated_count > 0 ? unit(acceptedQs / generated_count) : null,
    downstream_student_accuracy: unit(accuracy),
    latency_ms: int(r.latency_ms, 0),
    created_at,
  };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

type NlpRow = { aqg_run_id: string; question_id: string; generated_stem: string | null } & Record<string, unknown>;

// shortcut: AQG metrics are computed once at first sync; re-sync older runs if teachers keep editing for weeks.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function buildAqgRuns(supabase: any, runs: any[]) {
  if (!runs.length) return [];
  const { data, error } = await supabase
    .from("question_nlp_variables")
    .select("aqg_run_id, question_id, generated_stem, subject_phrase, verb_predicate, object_complement, modifiers, discourse_relation, entity_type, salience_score")
    .in("aqg_run_id", runs.map((r) => r.id));
  if (error) throw error;
  const nlp: NlpRow[] = data ?? [];
  const qids = [...new Set(nlp.map((n) => n.question_id))];
  const [vRes, aRes] = qids.length
    ? await Promise.all([
        supabase.from("question_variants").select("question_id, question_text").eq("is_default", true).in("question_id", qids),
        supabase.from("question_attempts").select("question_id, is_correct").in("question_id", qids).limit(10000),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  if (vRes.error || aRes.error) throw vRes.error ?? aRes.error;
  const stemNow = new Map<string, string>(
    vRes.data.map((v: { question_id: string; question_text: string }) => [v.question_id, v.question_text])
  );

  return runs.flatMap((r) => {
    const rows = nlp.filter((n) => n.aqg_run_id === r.id);
    const rowQids = new Set(rows.map((n) => n.question_id));
    const dists = rows
      .filter((n) => n.generated_stem && stemNow.has(n.question_id))
      .map((n) => editDistance(n.generated_stem!, stemNow.get(n.question_id)!));
    const correct = aRes.data
      .filter((a: { question_id: string }) => rowQids.has(a.question_id))
      .map((a: { is_correct: boolean }) => (a.is_correct ? 1 : 0));
    const nlpJson = rows.slice(0, 50).map((n) => ({
      subject_phrase: n.subject_phrase,
      verb_predicate: n.verb_predicate,
      object_complement: n.object_complement,
      modifiers: n.modifiers,
      discourse_relation: n.discourse_relation,
      entity_type: n.entity_type,
      salience_score: n.salience_score,
    }));
    return normalizeAqgRun(r, nlpJson, mean(dists), mean(correct), rowQids.size) ?? [];
  });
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
      // The shared secret travels in a header: never send it over plaintext.
      if (!URL.canParse(dwUrl) || new URL(dwUrl).protocol !== "https:") {
        return json({ ok: false, error: "WAREHOUSE_INGEST_URL must be https" }, 400);
      }

      const [att, evs, runs] = await Promise.all([
        supabase
          .from("question_attempts")
          .select("id, user_id, question_id, mode, tier, is_correct, is_skipped, time_ms, attempted_at, questions(quiz_id, quizzes(subject_id))")
          .is("dw_synced_at", null)
          .limit(200),
        supabase.from("feature_event_outbox").select("*").is("dw_synced_at", null).limit(200),
        supabase.from("aqg_runs").select("*").eq("status", "ok").is("dw_synced_at", null).limit(50),
      ]);
      for (const r of [att, evs, runs]) if (r.error) throw r.error;
      const attempts = att.data ?? [];
      const events = evs.data ?? [];
      const runRows = runs.data ?? [];
      const hash = (uid: string) => sha256Hex(`${salt}:${uid}`);

      // Rows that cannot be shaped are dropped but still marked synced below, so they never block the queue.
      const dwAttempts = (
        await Promise.all(attempts.map(async (a) => normalizeAttempt(a, await hash(String(a.user_id)))))
      ).filter((r) => r !== null);
      const dwEvents = (
        await Promise.all(
          events.map(async (e) => normalizeEvent(e, e.user_id ? await hash(String(e.user_id)) : "anon"))
        )
      ).filter((r) => r !== null);

      const subjectIds = [...new Set([...dwAttempts, ...dwEvents].map((r) => r.subject_id).filter((id) => id !== null))];
      const { data: subjRows, error: subjErr } = subjectIds.length
        ? await supabase.from("subjects").select("id, title").in("id", subjectIds)
        : { data: [], error: null };
      if (subjErr) throw subjErr;
      const subjects = (subjRows ?? []).map((s) => ({ subject_id: s.id, title: str(s.title, 200) }));

      const dwRuns = await buildAqgRuns(supabase, runRows);

      const res = await fetch(dwUrl, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dw-sync-secret": dwSecret },
        body: JSON.stringify({ attempts: dwAttempts, events: dwEvents, subjects, aqgRuns: dwRuns }),
      });
      if (!res.ok) throw new Error(`Warehouse ingest failed: ${res.status}`);

      const now = new Date().toISOString();
      const mark = async (table: string, rows: { id: string }[]) => {
        if (!rows.length) return;
        const { error } = await supabase.from(table).update({ dw_synced_at: now }).in("id", rows.map((x) => x.id));
        if (error) console.error(`mark ${table} synced failed (re-send is harmless):`, error.message);
      };
      await Promise.all([
        mark("question_attempts", attempts),
        mark("feature_event_outbox", events),
        mark("aqg_runs", runRows),
      ]);

      return json({
        ok: true,
        synced: { attempts: dwAttempts.length, events: dwEvents.length, subjects: subjects.length, aqgRuns: dwRuns.length },
      });
    }

    return json({ ok: false, error: "Unknown action" }, 400);
  } catch (err) {
    console.error("embed-and-sync-dw failed:", err);
    return json({ ok: false, error: "Internal error" }, 500);
  }
});
