-- Isolated Admin & Data Warehouse DB (Project 2): Admin Control Plane & Dashboard Views
CREATE SCHEMA IF NOT EXISTS admin_ops;

CREATE TABLE IF NOT EXISTS admin_ops.admin_users (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text UNIQUE NOT NULL,
  role text NOT NULL DEFAULT 'analyst' CHECK (role IN ('superadmin', 'analyst')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_ops.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid REFERENCES admin_ops.admin_users(user_id) ON DELETE SET NULL,
  action text NOT NULL,
  target text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_ops.dw_sync_watermarks (
  stream_name text PRIMARY KEY,
  last_synced_at timestamptz,
  rows_ingested bigint NOT NULL DEFAULT 0
);

-- Admin View 1: Most-Used Features (30d)
CREATE OR REPLACE VIEW dw.v_top_features AS
SELECT
  event_name,
  count(*)::bigint AS total_events,
  count(DISTINCT user_hash)::bigint AS unique_learners,
  max(occurred_at) AS last_seen_at
FROM dw.fact_feature_events
WHERE occurred_at >= now() - interval '30 days'
GROUP BY event_name
ORDER BY total_events DESC;

-- Admin View 2: Weekly Learner Velocity & Improvement
CREATE OR REPLACE VIEW dw.v_learner_velocity AS
SELECT
  week_start,
  count(DISTINCT user_hash)::bigint AS active_learners,
  sum(attempts_count)::bigint AS total_attempts,
  round(avg(accuracy_rate), 4) AS avg_accuracy,
  round(avg(avg_time_ms), 2) AS avg_response_ms,
  round(avg(delta_accuracy_vs_prev_week), 4) AS avg_weekly_improvement
FROM dw.fact_learning_velocity
GROUP BY week_start
ORDER BY week_start DESC;

-- Admin View 3: AQG Version Progress & Learning Inspector
CREATE OR REPLACE VIEW dw.v_aqg_version_progress AS
SELECT
  v.generation_version,
  v.provider,
  v.model_id,
  v.prompt_template_version,
  count(g.aqg_run_id)::bigint AS total_runs,
  coalesce(sum(g.generated_count), 0)::bigint AS total_generated,
  coalesce(sum(g.verified_count), 0)::bigint AS total_verified,
  round(
    CASE WHEN coalesce(sum(g.generated_count), 0) > 0
      THEN sum(g.verified_count)::numeric / sum(g.generated_count)
      ELSE 0 END, 4
  ) AS verification_rate,
  round(avg(g.acceptance_rate), 4) AS avg_acceptance_rate,
  round(avg(g.avg_teacher_edit_distance), 3) AS avg_edit_distance,
  round(avg(g.downstream_student_accuracy), 4) AS avg_student_accuracy,
  round(avg(g.latency_ms), 1) AS avg_latency_ms
FROM dw.dim_aqg_versions v
LEFT JOIN dw.fact_aqg_generations g ON g.generation_version = v.generation_version
GROUP BY v.generation_version, v.provider, v.model_id, v.prompt_template_version
ORDER BY max(g.created_at) DESC NULLS LAST;
