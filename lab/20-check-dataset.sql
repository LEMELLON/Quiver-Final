-- Integrity Verification Checks for Quiver IM Lab Dataset (Expected: 0 violations)

SELECT 'profiles' AS table_name, count(*) AS row_count FROM public.profiles
UNION ALL SELECT 'subjects', count(*) FROM public.subjects
UNION ALL SELECT 'subject_members', count(*) FROM public.subject_members
UNION ALL SELECT 'topics', count(*) FROM public.topics
UNION ALL SELECT 'sources', count(*) FROM public.sources
UNION ALL SELECT 'source_pages', count(*) FROM public.source_pages
UNION ALL SELECT 'source_chunks', count(*) FROM public.source_chunks
UNION ALL SELECT 'quizzes', count(*) FROM public.quizzes
UNION ALL SELECT 'quiz_sections', count(*) FROM public.quiz_sections
UNION ALL SELECT 'questions', count(*) FROM public.questions
UNION ALL SELECT 'question_variants', count(*) FROM public.question_variants
UNION ALL SELECT 'variant_answer_keys', count(*) FROM quiz_secrets.variant_answer_keys
UNION ALL SELECT 'aqg_runs', count(*) FROM public.aqg_runs
UNION ALL SELECT 'question_nlp_variables', count(*) FROM public.question_nlp_variables
UNION ALL SELECT 'quiz_sessions', count(*) FROM public.quiz_sessions
UNION ALL SELECT 'question_attempts', count(*) FROM public.question_attempts
UNION ALL SELECT 'user_question_mastery', count(*) FROM public.user_question_mastery
UNION ALL SELECT 'feature_event_outbox', count(*) FROM public.feature_event_outbox
UNION ALL SELECT 'audit_logs', count(*) FROM public.audit_logs
ORDER BY row_count DESC;

SELECT 'CHK-01_subjects_have_owner_member' AS check_id,
  count(*) AS violations
FROM public.subjects s
WHERE NOT EXISTS (
  SELECT 1 FROM public.subject_members sm
  WHERE sm.subject_id = s.id AND sm.user_id = s.owner_id AND sm.role = 'owner'
)
UNION ALL
SELECT 'CHK-02_questions_have_default_variant',
  count(*)
FROM public.questions q
WHERE NOT EXISTS (
  SELECT 1 FROM public.question_variants v
  WHERE v.question_id = q.id AND v.is_default = true
)
UNION ALL
SELECT 'CHK-03_variants_have_answer_key',
  count(*)
FROM public.question_variants v
WHERE NOT EXISTS (
  SELECT 1 FROM quiz_secrets.variant_answer_keys k WHERE k.variant_id = v.id
)
UNION ALL
SELECT 'CHK-04_attempts_valid_time_ms',
  count(*)
FROM public.question_attempts
WHERE time_ms < 0 OR time_ms > 3600000
UNION ALL
SELECT 'CHK-05_mastery_consistent_counts',
  count(*)
FROM public.user_question_mastery
WHERE times_seen < (times_correct + times_wrong + times_skipped)
UNION ALL
SELECT 'CHK-06_tier_domain_valid',
  count(*)
FROM public.questions
WHERE tier NOT IN (1, 2, 3)
UNION ALL
SELECT 'CHK-07_audit_logs_non_null_action',
  count(*)
FROM public.audit_logs
WHERE action NOT IN ('INSERT', 'UPDATE', 'DELETE');
