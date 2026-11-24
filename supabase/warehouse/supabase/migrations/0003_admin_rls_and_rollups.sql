-- Isolated Admin & Data Warehouse DB (Project 2): Strict Admin-Only RLS & Weekly Rollup Function
CREATE OR REPLACE FUNCTION admin_ops.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = admin_ops
AS $$
  SELECT EXISTS (
    SELECT 1 FROM admin_ops.admin_users WHERE user_id = auth.uid()
  );
$$;

ALTER TABLE dw.dim_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE dw.dim_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE dw.dim_aqg_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE dw.fact_feature_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE dw.fact_question_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE dw.fact_learning_velocity ENABLE ROW LEVEL SECURITY;
ALTER TABLE dw.fact_aqg_generations ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_ops.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_ops.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_ops.dw_sync_watermarks ENABLE ROW LEVEL SECURITY;

-- Strict read-only access for verified platform admins; writes via service_role ingest only
CREATE POLICY dw_admin_read_users ON dw.dim_users FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY dw_admin_read_subjects ON dw.dim_subjects FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY dw_admin_read_versions ON dw.dim_aqg_versions FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY dw_admin_read_events ON dw.fact_feature_events FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY dw_admin_read_attempts ON dw.fact_question_attempts FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY dw_admin_read_velocity ON dw.fact_learning_velocity FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY dw_admin_read_aqg ON dw.fact_aqg_generations FOR SELECT USING (admin_ops.is_platform_admin());

CREATE POLICY admin_users_self ON admin_ops.admin_users FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY admin_audit_read ON admin_ops.admin_audit_logs FOR SELECT USING (admin_ops.is_platform_admin());
CREATE POLICY admin_audit_insert ON admin_ops.admin_audit_logs FOR INSERT WITH CHECK (admin_ops.is_platform_admin());
CREATE POLICY admin_watermarks_read ON admin_ops.dw_sync_watermarks FOR SELECT USING (admin_ops.is_platform_admin());

-- Recompute weekly learning velocity with week-over-week accuracy delta
CREATE OR REPLACE FUNCTION dw.refresh_learning_velocity()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = dw
AS $$
  WITH weekly AS (
    SELECT
      date_trunc('week', occurred_at)::date AS week_start,
      user_hash,
      COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid) AS subject_id,
      count(*)::int AS attempts_count,
      avg(CASE WHEN is_correct THEN 1.0 ELSE 0.0 END)::numeric(5,4) AS accuracy_rate,
      avg(time_ms)::numeric(10,2) AS avg_time_ms
    FROM dw.fact_question_attempts
    GROUP BY 1, 2, 3
  ),
  with_delta AS (
    SELECT
      week_start,
      user_hash,
      subject_id,
      attempts_count,
      accuracy_rate,
      avg_time_ms,
      (accuracy_rate - LAG(accuracy_rate) OVER (PARTITION BY user_hash, subject_id ORDER BY week_start))::numeric(6,4)
        AS delta_accuracy_vs_prev_week
    FROM weekly
  )
  INSERT INTO dw.fact_learning_velocity (
    week_start, user_hash, subject_id, attempts_count, accuracy_rate, avg_time_ms, delta_accuracy_vs_prev_week
  )
  SELECT * FROM with_delta
  ON CONFLICT (week_start, user_hash, subject_id) DO UPDATE SET
    attempts_count = EXCLUDED.attempts_count,
    accuracy_rate = EXCLUDED.accuracy_rate,
    avg_time_ms = EXCLUDED.avg_time_ms,
    delta_accuracy_vs_prev_week = EXCLUDED.delta_accuracy_vs_prev_week;
$$;
