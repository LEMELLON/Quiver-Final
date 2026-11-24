// Edge Function (Project 1): service-role user/subject/quiz management for the admin app (Project 2).
// Auth: x-dw-sync-secret header must equal DW_SYNC_SHARED_SECRET. Body: { action, id? }.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body: unknown, status = 200) => Response.json(body, { status });

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Compare hashes so length differences do not leak and the loop is constant-time.
async function secretMatches(given: string | null, expected: string): Promise<boolean> {
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([sha256Hex(given), sha256Hex(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const secret = Deno.env.get("DW_SYNC_SHARED_SECRET") ?? "";
  if (!(await secretMatches(req.headers.get("x-dw-sync-secret"), secret))) {
    return json({ error: "unauthorized" }, 401);
  }

  let body: { action?: unknown; id?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const { action, id } = body;
  const isDelete = typeof action === "string" && action.startsWith("delete_");
  if (isDelete && (typeof id !== "string" || !UUID_RE.test(id))) {
    return json({ error: "id must be a UUID" }, 400);
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  try {
    switch (action) {
      case "list_users": {
        const data = [];
        for (let page = 1; ; page++) {
          const { data: res, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
          if (error) throw error;
          for (const u of res.users) {
            data.push({ id: u.id, email: u.email ?? null, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at ?? null });
          }
          if (res.users.length < 1000) break;
        }
        return json({ data });
      }
      case "delete_user": {
        const { error } = await supabase.auth.admin.deleteUser(id as string);
        if (error) throw error;
        return json({ data: { deleted: id } });
      }
      case "list_subjects": {
        const { data, error } = await supabase.from("subjects").select("id, title, owner_id, created_at").order("created_at", { ascending: false });
        if (error) throw error;
        return json({ data });
      }
      case "list_quizzes": {
        const { data, error } = await supabase.from("quizzes").select("id, title, subject_id, created_at").order("created_at", { ascending: false });
        if (error) throw error;
        return json({ data });
      }
      case "delete_subject":
      case "delete_quiz": {
        const { error } = await supabase.from(action === "delete_subject" ? "subjects" : "quizzes").delete().eq("id", id as string);
        if (error) throw error;
        return json({ data: { deleted: id } });
      }
      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (err) {
    console.error('admin-bridge', err);
    return json({ error: 'internal error' }, 500);
  }
});
