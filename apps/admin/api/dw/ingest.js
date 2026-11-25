import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '2mb',
    },
  },
};

const MAX_BYTES = 2 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/;

function sha256Buf(value) {
  return createHash('sha256').update(String(value)).digest();
}

function secretMatches(given, expected) {
  if (typeof given !== 'string' || !given || !expected) return false;
  return timingSafeEqual(sha256Buf(given), sha256Buf(expected));
}

const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
const isUuidOrNull = (v) => v === null || isUuid(v);
const isIsoDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isIntMin = (v, min, max = Infinity) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const isUnitOrNull = (v) =>
  v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function validatePayload(body) {
  if (!isPlainObject(body)) return 'Body must be a JSON object';

  const { attempts, events, subjects, aqgRuns } = body;
  if (!Array.isArray(attempts) || attempts.length > 500) return 'Invalid attempts array (max 500)';
  if (!Array.isArray(events) || events.length > 500) return 'Invalid events array (max 500)';
  if (!Array.isArray(subjects) || subjects.length > 500) return 'Invalid subjects array (max 500)';
  if (!Array.isArray(aqgRuns) || aqgRuns.length > 100) return 'Invalid aqgRuns array (max 100)';

  for (const a of attempts) {
    if (!isPlainObject(a)) return 'Invalid attempt item';
    if (!isUuid(a.id) || typeof a.user_hash !== 'string' || !SHA256_RE.test(a.user_hash)) {
      return 'Invalid attempt id or user_hash';
    }
    if (!isUuidOrNull(a.subject_id) || !isUuidOrNull(a.quiz_id) || !isUuidOrNull(a.question_id)) {
      return 'Invalid attempt foreign UUID';
    }
    if (typeof a.mode !== 'string' || a.mode.length > 20) return 'Invalid attempt mode';
    if (a.tier !== null && !isIntMin(a.tier, 1, 3)) return 'Invalid attempt tier';
    if (typeof a.is_correct !== 'boolean' || typeof a.is_skipped !== 'boolean') {
      return 'Invalid attempt boolean flags';
    }
    if (a.time_ms !== null && !isIntMin(a.time_ms, 0)) return 'Invalid attempt time_ms';
    if (!isIsoDate(a.occurred_at)) return 'Invalid attempt occurred_at';
  }

  for (const e of events) {
    if (!isPlainObject(e)) return 'Invalid event item';
    const validUser = e.user_hash === 'anon' || (typeof e.user_hash === 'string' && SHA256_RE.test(e.user_hash));
    if (!isUuid(e.id) || !validUser) return 'Invalid event id or user_hash';
    if (!isUuidOrNull(e.subject_id)) return 'Invalid event subject_id';
    if (typeof e.event_name !== 'string' || e.event_name.length > 60) return 'Invalid event_name';
    if (e.route !== null && (typeof e.route !== 'string' || e.route.length > 200)) return 'Invalid event route';
    if (!isPlainObject(e.payload) || JSON.stringify(e.payload).length > 2048) {
      return 'Invalid event payload (max 2048 bytes)';
    }
    if (!isIsoDate(e.occurred_at)) return 'Invalid event occurred_at';
  }

  for (const s of subjects) {
    if (!isPlainObject(s) || !isUuid(s.subject_id) || typeof s.title !== 'string' || s.title.length > 200) {
      return 'Invalid subject item';
    }
  }

  for (const r of aqgRuns) {
    if (!isPlainObject(r) || !isUuid(r.aqg_run_id)) return 'Invalid aqgRun id';
    if (typeof r.generation_version !== 'string' || r.generation_version.length > 200) {
      return 'Invalid generation_version';
    }
    if (typeof r.provider !== 'string' || r.provider.length > 40) return 'Invalid provider';
    if (typeof r.model_id !== 'string' || r.model_id.length > 120) return 'Invalid model_id';
    if (typeof r.prompt_template_version !== 'string' || r.prompt_template_version.length > 40) {
      return 'Invalid prompt_template_version';
    }
    if (r.context_excerpt !== null && (typeof r.context_excerpt !== 'string' || r.context_excerpt.length > 2000)) {
      return 'Invalid context_excerpt';
    }
    if (!Array.isArray(r.nlp_variables_json) || r.nlp_variables_json.length > 50) {
      return 'Invalid nlp_variables_json';
    }
    if (!isIntMin(r.generated_count, 0) || !isIntMin(r.verified_count, 0)) {
      return 'Invalid aqgRun counts';
    }
    if (
      !isUnitOrNull(r.avg_teacher_edit_distance) ||
      !isUnitOrNull(r.acceptance_rate) ||
      !isUnitOrNull(r.downstream_student_accuracy)
    ) {
      return 'Invalid aqgRun unit metric';
    }
    if (r.latency_ms !== null && !isIntMin(r.latency_ms, 0)) return 'Invalid aqgRun latency_ms';
    if (!isIsoDate(r.created_at)) return 'Invalid aqgRun created_at';
  }

  return null;
}

async function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BYTES) {
        const err = new Error('Payload too large');
        err.status = 413;
        throw err;
      }
      return JSON.parse(req.body);
    }
    if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > MAX_BYTES) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    return req.body;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const expectedSecret = process.env.DW_SYNC_SHARED_SECRET;
  const supabaseUrl = process.env.NEXT_PUBLIC_ADMIN_SUPABASE_URL;
  const serviceKey = process.env.ADMIN_SUPABASE_SERVICE_ROLE_KEY;

  if (!expectedSecret || !supabaseUrl || !serviceKey) {
    return res.status(500).json({ error: 'Server environment is not configured' });
  }

  const rawHeader = req.headers['x-dw-sync-secret'];
  const givenSecret = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!secretMatches(givenSecret, expectedSecret)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const contentLength = Number(req.headers['content-length'] ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BYTES) {
    return res.status(413).json({ error: 'Payload exceeds 2MB limit' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message || 'Invalid JSON' });
  }

  const validationError = validatePayload(body);
  if (validationError) {
    return res.status(400).json({ error: validationError });
  }

  const { attempts, events, subjects, aqgRuns } = body;
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    // 1. Upsert dim_users from attempts + events
    const userMap = new Map();
    for (const row of [...attempts, ...events]) {
      const prev = userMap.get(row.user_hash);
      if (!prev || row.occurred_at > prev) {
        userMap.set(row.user_hash, row.occurred_at);
      }
    }
    if (userMap.size > 0) {
      const dimUsers = Array.from(userMap.entries()).map(([user_hash, last_active_at]) => ({
        user_hash,
        last_active_at,
      }));
      const { error } = await supabase.schema('dw').rpc('upsert_dim_users', { p_rows: dimUsers });
      if (error) throw error;
    }

    // 2. Upsert dim_subjects
    if (subjects.length > 0) {
      const now = new Date().toISOString();
      const dimSubjects = subjects.map((s) => ({
        subject_id: s.subject_id,
        title: s.title,
        updated_at: now,
      }));
      const { error } = await supabase
        .schema('dw')
        .from('dim_subjects')
        .upsert(dimSubjects, { onConflict: 'subject_id' });
      if (error) throw error;
    }

    // 3. Upsert dim_aqg_versions (must precede fact_aqg_generations FK)
    if (aqgRuns.length > 0) {
      const versionMap = new Map();
      for (const r of aqgRuns) {
        if (!versionMap.has(r.generation_version)) {
          versionMap.set(r.generation_version, {
            generation_version: r.generation_version,
            provider: r.provider,
            model_id: r.model_id,
            prompt_template_version: r.prompt_template_version,
          });
        }
      }
      const { error: verErr } = await supabase
        .schema('dw')
        .from('dim_aqg_versions')
        .upsert(Array.from(versionMap.values()), { onConflict: 'generation_version' });
      if (verErr) throw verErr;
    }

    // 4. Upsert fact_question_attempts
    if (attempts.length > 0) {
      const { error } = await supabase
        .schema('dw')
        .from('fact_question_attempts')
        .upsert(attempts, { onConflict: 'id' });
      if (error) throw error;
    }

    // 5. Upsert fact_feature_events
    if (events.length > 0) {
      const { error } = await supabase
        .schema('dw')
        .from('fact_feature_events')
        .upsert(events, { onConflict: 'id' });
      if (error) throw error;
    }

    // 6. Upsert fact_aqg_generations
    if (aqgRuns.length > 0) {
      const factRuns = aqgRuns.map((r) => ({
        aqg_run_id: r.aqg_run_id,
        generation_version: r.generation_version,
        provider: r.provider,
        model_id: r.model_id,
        context_excerpt: r.context_excerpt,
        nlp_variables_json: r.nlp_variables_json,
        generated_count: r.generated_count,
        verified_count: r.verified_count,
        avg_teacher_edit_distance: r.avg_teacher_edit_distance,
        acceptance_rate: r.acceptance_rate,
        downstream_student_accuracy: r.downstream_student_accuracy,
        latency_ms: r.latency_ms,
        created_at: r.created_at,
      }));
      const { error } = await supabase
        .schema('dw')
        .from('fact_aqg_generations')
        .upsert(factRuns, { onConflict: 'aqg_run_id' });
      if (error) throw error;
    }

    // 7. Refresh weekly learning velocity rollup
    if (attempts.length > 0) {
      const { error } = await supabase.schema('dw').rpc('refresh_learning_velocity');
      if (error) throw error;
    }

    // 8. Bump sync watermarks
    const watermarks = [
      { stream_name: 'question_attempts', n: attempts.length },
      { stream_name: 'feature_events', n: events.length },
      { stream_name: 'subjects', n: subjects.length },
      { stream_name: 'aqg_runs', n: aqgRuns.length },
    ].filter((w) => w.n > 0);

    if (watermarks.length > 0) {
      const { error } = await supabase.schema('admin_ops').rpc('bump_watermarks', { p_rows: watermarks });
      if (error) throw error;
    }

    return res.status(200).json({
      ok: true,
      ingested: {
        attempts: attempts.length,
        events: events.length,
        subjects: subjects.length,
        aqgRuns: aqgRuns.length,
      },
    });
  } catch (err) {
    console.error('dw/ingest error:', err);
    return res.status(500).json({ error: 'Warehouse ingest failed' });
  }
}
