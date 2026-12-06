-- Independent Source-to-Warehouse Reconciliation Checks (5 of 5 must PASS)

WITH checks AS (
  SELECT
    'ETL-01_question_attempts_count' AS check_id,
    (SELECT count(*)::bigint FROM public.question_attempts) AS source_val,
    (SELECT count(*)::bigint FROM dw.fact_question_attempts) AS dw_val
  UNION ALL
  SELECT
    'ETL-02_correct_attempts_count',
    (SELECT count(*)::bigint FROM public.question_attempts WHERE is_correct = true),
    (SELECT count(*)::bigint FROM dw.fact_question_attempts WHERE is_correct = true)
  UNION ALL
  SELECT
    'ETL-03_aqg_generated_sum',
    (SELECT COALESCE(sum(generated_count), 0)::bigint FROM public.aqg_runs),
    (SELECT COALESCE(sum(generated_count), 0)::bigint FROM dw.fact_aqg_generations)
  UNION ALL
  SELECT
    'ETL-04_feature_events_count',
    (SELECT count(*)::bigint FROM public.feature_event_outbox WHERE user_id IS NOT NULL),
    (SELECT count(*)::bigint FROM dw.fact_feature_events)
  UNION ALL
  SELECT
    'ETL-05_duplicate_fact_keys',
    0::bigint,
    (SELECT count(*)::bigint FROM (
       SELECT id FROM dw.fact_question_attempts GROUP BY id HAVING count(*) > 1
     ) d)
)
SELECT
  check_id,
  source_val,
  dw_val,
  CASE WHEN source_val = dw_val THEN 'PASS' ELSE 'FAIL' END AS outcome
FROM checks
ORDER BY check_id;
