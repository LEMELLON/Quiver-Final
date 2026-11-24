-- Isolated Admin & Data Warehouse DB (Project 2): Star Schema (FF5 + FF6)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS dw;

-- Dimensions
CREATE TABLE IF NOT EXISTS dw.dim_users (
  user_hash text PRIMARY KEY,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dw.dim_subjects (
  subject_id uuid PRIMARY KEY,
  title text NOT NULL,
  category text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dw.dim_aqg_versions (
  generation_version text PRIMARY KEY,
  provider text NOT NULL,
  model_id text NOT NULL,
  prompt_template_version text NOT NULL,
  notes text,
  first_seen_at timestamptz NOT NULL DEFAULT now()
);

-- Facts
CREATE TABLE IF NOT EXISTS dw.fact_feature_events (
  id uuid PRIMARY KEY,
  user_hash text NOT NULL REFERENCES dw.dim_users(user_hash) ON DELETE CASCADE,
  subject_id uuid,
  event_name text NOT NULL,
  route text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dw_feature_events_time
  ON dw.fact_feature_events (event_name, occurred_at DESC);

CREATE TABLE IF NOT EXISTS dw.fact_question_attempts (
  id uuid PRIMARY KEY,
  user_hash text NOT NULL REFERENCES dw.dim_users(user_hash) ON DELETE CASCADE,
  subject_id uuid,
  quiz_id uuid,
  question_id uuid,
  mode text NOT NULL,
  tier smallint,
  is_correct boolean NOT NULL,
  is_skipped boolean NOT NULL DEFAULT false,
  time_ms int,
  occurred_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dw_attempts_user_time
  ON dw.fact_question_attempts (user_hash, occurred_at DESC);

CREATE TABLE IF NOT EXISTS dw.fact_learning_velocity (
  week_start date NOT NULL,
  user_hash text NOT NULL,
  subject_id uuid,
  attempts_count int NOT NULL,
  accuracy_rate numeric(5,4),
  avg_time_ms numeric(10,2),
  delta_accuracy_vs_prev_week numeric(6,4),
  PRIMARY KEY (week_start, user_hash, subject_id)
);

CREATE TABLE IF NOT EXISTS dw.fact_aqg_generations (
  aqg_run_id uuid PRIMARY KEY,
  generation_version text NOT NULL REFERENCES dw.dim_aqg_versions(generation_version),
  provider text NOT NULL,
  model_id text NOT NULL,
  context_excerpt text,
  nlp_variables_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  generated_count int NOT NULL DEFAULT 0,
  verified_count int NOT NULL DEFAULT 0,
  avg_teacher_edit_distance numeric(6,3),
  acceptance_rate numeric(5,4),
  downstream_student_accuracy numeric(5,4),
  latency_ms int,
  created_at timestamptz NOT NULL
);
