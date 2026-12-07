-- Warehouse Migration 0007: Conformed Date Dimension + Research BI Views (BI-04 Subject Mastery & BI-05 Cognitive Tier Difficulty)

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
  to_char(d, 'YYYYMMDD')::int AS date_key,
  d::date AS full_date,
  date_trunc('week', d)::date AS week_start,
  EXTRACT(MONTH FROM d)::int AS month_num,
  EXTRACT(ISODOW FROM d)::int AS iso_dow,
  (EXTRACT(ISODOW FROM d)::int IN (6, 7)) AS is_weekend
FROM generate_series('2026-01-01'::date, '2027-12-31'::date, '1 day'::interval) AS d
ON CONFLICT (date_key) DO NOTHING;

ALTER TABLE dw.dim_date ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dw_admin_read_date ON dw.dim_date;
CREATE POLICY dw_admin_read_date
  ON dw.dim_date FOR SELECT
  USING (admin_ops.is_platform_admin());

-- BI-04: Subject Mastery & Difficulty
CREATE OR REPLACE VIEW dw.v_subject_mastery
WITH (security_invoker = true) AS
SELECT
  f.subject_id,
  COALESCE(s.title, 'Unassigned Subject') AS subject_title,
  count(*)::bigint AS total_attempts,
  count(DISTINCT f.user_hash)::bigint AS unique_learners,
  round(avg(CASE WHEN f.is_correct THEN 1.0 ELSE 0.0 END), 4) AS avg_accuracy,
  round(avg(CASE WHEN f.is_skipped THEN 1.0 ELSE 0.0 END), 4) AS skip_rate,
  round(avg(f.time_ms), 1) AS avg_response_ms
FROM dw.fact_question_attempts f
LEFT JOIN dw.dim_subjects s ON s.subject_id = f.subject_id
GROUP BY f.subject_id, COALESCE(s.title, 'Unassigned Subject')
ORDER BY total_attempts DESC, subject_title ASC;

-- BI-05: Cognitive Tier Difficulty (Tier 1 Recall, Tier 2 Comprehension, Tier 3 Application)
CREATE OR REPLACE VIEW dw.v_tier_difficulty
WITH (security_invoker = true) AS
SELECT
  COALESCE(tier, 1) AS tier,
  CASE COALESCE(tier, 1)
    WHEN 1 THEN 'Tier 1: Recall'
    WHEN 2 THEN 'Tier 2: Comprehension'
    WHEN 3 THEN 'Tier 3: Application'
    ELSE 'Tier ' || COALESCE(tier, 1)::text
  END AS tier_label,
  count(*)::bigint AS total_attempts,
  count(DISTINCT user_hash)::bigint AS unique_learners,
  round(avg(CASE WHEN is_correct THEN 1.0 ELSE 0.0 END), 4) AS avg_accuracy,
  round(avg(CASE WHEN is_skipped THEN 1.0 ELSE 0.0 END), 4) AS skip_rate,
  round(avg(time_ms), 1) AS avg_response_ms
FROM dw.fact_question_attempts
GROUP BY COALESCE(tier, 1)
ORDER BY COALESCE(tier, 1) ASC;

GRANT SELECT ON dw.dim_date, dw.v_subject_mastery, dw.v_tier_difficulty TO authenticated, service_role;
