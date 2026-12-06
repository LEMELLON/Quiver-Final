-- Quiver IM Lab: Star Schema Data Warehouse & Transactional Incremental ETL (dw.run_etl())
-- Mirrors supabase/warehouse/supabase/migrations/0001..0006 inside the lab database.

CREATE SCHEMA IF NOT EXISTS dw;

CREATE TABLE IF NOT EXISTS dw.dim_date (
  date_key int PRIMARY KEY,
  full_date date UNIQUE NOT NULL,
  week_start date NOT NULL,
  month_num int NOT NULL,
  iso_dow int NOT NULL,
  is_weekend boolean NOT NULL
);

INSERT INTO dw.dim_date (date_key, full_date, week_start, month_num, iso_dow, is_weekend)
SELECT
  to_char(d, 'YYYYMMDD')::int,
  d::date,
  date_trunc('week', d)::date,
  EXTRACT(MONTH FROM d)::int,
  EXTRACT(ISODOW FROM d)::int,
  (EXTRACT(ISODOW FROM d) IN (6, 7))
FROM generate_series(date '2026-01-01', date '2027-12-31', interval '1 day') AS d
ON CONFLICT (date_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS dw.dim_users (
  user_hash text PRIMARY KEY,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dw.dim_subjects (
  subject_id uuid PRIMARY KEY,
  title text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dw.dim_aqg_versions (
  generation_version text PRIMARY KEY,
  provider text NOT NULL,
  model_id text NOT NULL,
  prompt_template_version text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dw.fact_question_attempts (
  id uuid PRIMARY KEY,
  date_key int NOT NULL REFERENCES dw.dim_date(date_key),
  user_hash text NOT NULL REFERENCES dw.dim_users(user_hash),
  subject_id uuid REFERENCES dw.dim_subjects(subject_id),
  quiz_id uuid,
  question_id uuid,
  mode text NOT NULL,
  tier smallint,
  is_correct boolean NOT NULL,
  is_skipped boolean NOT NULL DEFAULT false,
  time_ms int CHECK (time_ms >= 0),
  occurred_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS dw.fact_feature_events (
  id uuid PRIMARY KEY,
  date_key int NOT NULL REFERENCES dw.dim_date(date_key),
  user_hash text NOT NULL REFERENCES dw.dim_users(user_hash),
  subject_id uuid,
  event_name text NOT NULL,
  route text,
  occurred_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS dw.fact_learning_velocity (
  week_start date NOT NULL,
  user_hash text NOT NULL REFERENCES dw.dim_users(user_hash),
  subject_id uuid NOT NULL,
  attempts_count int NOT NULL CHECK (attempts_count >= 0),
  accuracy_rate numeric(5,4),
  avg_time_ms numeric(10,2),
  PRIMARY KEY (week_start, user_hash, subject_id)
);

CREATE TABLE IF NOT EXISTS dw.fact_aqg_generations (
  aqg_run_id uuid PRIMARY KEY,
  generation_version text NOT NULL REFERENCES dw.dim_aqg_versions(generation_version),
  provider text NOT NULL,
  model_id text NOT NULL,
  generated_count int NOT NULL CHECK (generated_count >= 0),
  verified_count int NOT NULL CHECK (verified_count >= 0),
  acceptance_rate numeric(5,4),
  latency_ms int,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS dw.etl_runs (
  run_id serial PRIMARY KEY,
  watermark_from timestamptz NOT NULL,
  watermark_to timestamptz NOT NULL,
  attempts_loaded int NOT NULL DEFAULT 0,
  events_loaded int NOT NULL DEFAULT 0,
  aqg_loaded int NOT NULL DEFAULT 0,
  rejected_rows int NOT NULL DEFAULT 0,
  status text NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dw.etl_rejects (
  id bigserial PRIMARY KEY,
  run_id int REFERENCES dw.etl_runs(run_id),
  source_table text NOT NULL,
  source_id uuid,
  reason text NOT NULL,
  rejected_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION dw.run_etl(p_salt text DEFAULT 'quiver-im-lab-salt')
RETURNS TABLE (
  run_id int,
  watermark_from timestamptz,
  watermark_to timestamptz,
  attempts_loaded int,
  events_loaded int,
  aqg_loaded int,
  rejected_rows int
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_wm_from timestamptz;
  v_wm_to timestamptz := clock_timestamp();
  v_run_id int;
  v_att int := 0;
  v_evt int := 0;
  v_aqg int := 0;
  v_rej int := 0;
BEGIN
  SELECT COALESCE(max(er.watermark_to), timestamptz '1970-01-01 00:00:00+00')
  INTO v_wm_from
  FROM dw.etl_runs er
  WHERE er.status = 'ok';

  INSERT INTO dw.etl_runs (watermark_from, watermark_to, status)
  VALUES (v_wm_from, v_wm_to, 'running')
  RETURNING dw.etl_runs.run_id INTO v_run_id;

  -- 1. Upsert Dimensions (SCD Type 1)
  INSERT INTO dw.dim_users (user_hash, first_seen_at, last_active_at)
  SELECT DISTINCT
    encode(digest(p.id::text || p_salt, 'sha256'), 'hex'),
    p.created_at,
    now()
  FROM public.profiles p
  ON CONFLICT (user_hash) DO UPDATE SET last_active_at = EXCLUDED.last_active_at;

  INSERT INTO dw.dim_subjects (subject_id, title, updated_at)
  SELECT s.id, s.title, s.updated_at
  FROM public.subjects s
  ON CONFLICT (subject_id) DO UPDATE SET title = EXCLUDED.title, updated_at = EXCLUDED.updated_at;

  INSERT INTO dw.dim_aqg_versions (generation_version, provider, model_id, prompt_template_version, first_seen_at)
  SELECT DISTINCT ON (r.generation_version)
    r.generation_version, r.provider, r.model_id, r.prompt_template_version, r.created_at
  FROM public.aqg_runs r
  ORDER BY r.generation_version, r.created_at
  ON CONFLICT (generation_version) DO NOTHING;

  -- 2. Quarantine orphan attempts if any
  INSERT INTO dw.etl_rejects (run_id, source_table, source_id, reason)
  SELECT v_run_id, 'question_attempts', qa.id, 'missing_quiz_or_subject'
  FROM public.question_attempts qa
  LEFT JOIN public.questions qu ON qu.id = qa.question_id
  LEFT JOIN public.quizzes qz ON qz.id = qu.quiz_id
  WHERE qa.attempted_at > v_wm_from AND qa.attempted_at <= v_wm_to
    AND qz.subject_id IS NULL;
  GET DIAGNOSTICS v_rej = ROW_COUNT;

  -- 3. Incremental Load: fact_question_attempts
  INSERT INTO dw.fact_question_attempts (
    id, date_key, user_hash, subject_id, quiz_id, question_id, mode, tier, is_correct, is_skipped, time_ms, occurred_at
  )
  SELECT
    qa.id,
    to_char((qa.attempted_at AT TIME ZONE 'Asia/Manila')::date, 'YYYYMMDD')::int,
    encode(digest(qa.user_id::text || p_salt, 'sha256'), 'hex'),
    qz.subject_id,
    qz.id,
    qa.question_id,
    qa.mode,
    qa.tier,
    qa.is_correct,
    qa.is_skipped,
    COALESCE(qa.time_ms, 0),
    qa.attempted_at
  FROM public.question_attempts qa
  JOIN public.questions qu ON qu.id = qa.question_id
  JOIN public.quizzes qz ON qz.id = qu.quiz_id
  WHERE qa.attempted_at > v_wm_from AND qa.attempted_at <= v_wm_to
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_att = ROW_COUNT;

  -- 4. Incremental Load: fact_feature_events
  INSERT INTO dw.fact_feature_events (id, date_key, user_hash, subject_id, event_name, route, occurred_at)
  SELECT
    fe.id,
    to_char((fe.created_at AT TIME ZONE 'Asia/Manila')::date, 'YYYYMMDD')::int,
    encode(digest(fe.user_id::text || p_salt, 'sha256'), 'hex'),
    fe.subject_id,
    fe.event_name,
    fe.route,
    fe.created_at
  FROM public.feature_event_outbox fe
  WHERE fe.created_at > v_wm_from AND fe.created_at <= v_wm_to
    AND fe.user_id IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_evt = ROW_COUNT;

  -- 5. Incremental Load: fact_aqg_generations
  INSERT INTO dw.fact_aqg_generations (
    aqg_run_id, generation_version, provider, model_id, generated_count, verified_count, acceptance_rate, latency_ms, created_at
  )
  SELECT
    r.id,
    r.generation_version,
    r.provider,
    r.model_id,
    r.generated_count,
    r.verified_count,
    CASE WHEN r.generated_count > 0 THEN round(r.verified_count::numeric / r.generated_count, 4) ELSE 0 END,
    r.latency_ms,
    r.created_at
  FROM public.aqg_runs r
  WHERE r.created_at > v_wm_from AND r.created_at <= v_wm_to
  ON CONFLICT (aqg_run_id) DO NOTHING;
  GET DIAGNOSTICS v_aqg = ROW_COUNT;

  -- 6. Rebuild weekly learning velocity rollup idempotently
  TRUNCATE dw.fact_learning_velocity;
  INSERT INTO dw.fact_learning_velocity (week_start, user_hash, subject_id, attempts_count, accuracy_rate, avg_time_ms)
  SELECT
    date_trunc('week', f.occurred_at AT TIME ZONE 'Asia/Manila')::date,
    f.user_hash,
    f.subject_id,
    count(*)::int,
    round(avg(CASE WHEN f.is_correct THEN 1.0 ELSE 0.0 END), 4),
    round(avg(f.time_ms)::numeric, 2)
  FROM dw.fact_question_attempts f
  WHERE f.subject_id IS NOT NULL
  GROUP BY 1, 2, 3;

  UPDATE dw.etl_runs
  SET attempts_loaded = v_att, events_loaded = v_evt, aqg_loaded = v_aqg, rejected_rows = v_rej, status = 'ok'
  WHERE dw.etl_runs.run_id = v_run_id;

  RETURN QUERY SELECT v_run_id, v_wm_from, v_wm_to, v_att, v_evt, v_aqg, v_rej;
END;
$$;
