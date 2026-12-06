-- Deterministic Synthetic Dataset Generator for Quiver IM Lab (>= 70,000 rows)
-- Produces zero PII; all users, subjects, chunks, questions, and attempts are synthetic.

SELECT setseed(0.42);

-- Disable heavy audit trigger during bulk seed so audit_logs can be seeded cleanly
ALTER TABLE public.subjects DISABLE TRIGGER trg_audit_subjects;
ALTER TABLE public.quizzes DISABLE TRIGGER trg_audit_quizzes;
ALTER TABLE public.questions DISABLE TRIGGER trg_audit_questions;
ALTER TABLE public.question_attempts DISABLE TRIGGER trg_audit_question_attempts;

-- 1. 450 synthetic users in auth.users (triggers handle_new_user -> public.profiles)
INSERT INTO auth.users (id, email, raw_user_meta_data, created_at)
SELECT
  gen_random_uuid(),
  format('learner_%03s@quiver.synthetic.local', g),
  jsonb_build_object('full_name', format('Learner %03s', g)),
  timestamptz '2026-06-01 08:00:00+08' + (g || ' minutes')::interval
FROM generate_series(1, 450) AS g;

-- 2. 40 subjects (triggers add_subject_owner_member -> public.subject_members)
WITH numbered_users AS (
  SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM public.profiles
)
INSERT INTO public.subjects (id, owner_id, title, description, created_at, updated_at)
SELECT
  gen_random_uuid(),
  u.id,
  format('CS-%s: %s', 100 + g,
    (ARRAY['Database Systems', 'Information Management', 'Operating Systems', 'Computer Networks',
           'Data Structures', 'Software Engineering', 'Machine Learning', 'Web Architecture'])[1 + (g % 8)]),
  format('Synthetic IM lab course %s', g),
  timestamptz '2026-06-01 09:00:00+08' + (g || ' hours')::interval,
  timestamptz '2026-06-01 09:00:00+08' + (g || ' hours')::interval
FROM generate_series(1, 40) AS g
JOIN numbered_users u ON u.rn = 1 + ((g - 1) % 45);

-- 3. 1,350 additional subject memberships (editors & viewers)
WITH subj AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS srn FROM public.subjects),
     usr  AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS urn FROM public.profiles)
INSERT INTO public.subject_members (subject_id, user_id, role)
SELECT
  s.id,
  u.id,
  CASE WHEN g % 7 = 0 THEN 'editor' ELSE 'viewer' END
FROM generate_series(1, 1350) AS g
JOIN subj s ON s.srn = 1 + ((g - 1) % 40)
JOIN usr  u ON u.urn = 1 + ((g * 13) % 450)
ON CONFLICT (subject_id, user_id) DO NOTHING;

-- 4. 120 topics (3 per subject)
WITH subj AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS srn FROM public.subjects)
INSERT INTO public.topics (id, subject_id, title, sort_order)
SELECT
  gen_random_uuid(),
  s.id,
  format('Module %s: Core Concepts', ((g - 1) % 3) + 1),
  ((g - 1) % 3) + 1
FROM generate_series(1, 120) AS g
JOIN subj s ON s.srn = 1 + ((g - 1) / 3);

-- 5. 120 sources (3 per subject)
WITH tpc AS (
  SELECT id, subject_id, row_number() OVER (ORDER BY subject_id, sort_order, id) AS trn
  FROM public.topics
)
INSERT INTO public.sources (id, subject_id, topic_id, filename, mime_type, storage_path, page_count)
SELECT
  gen_random_uuid(),
  t.subject_id,
  t.id,
  format('lecture_module_%03s.pdf', t.trn),
  'application/pdf',
  format('synthetic/%s/lecture_%03s.pdf', t.subject_id, t.trn),
  12
FROM tpc t;

-- 6. 1,440 source_pages (12 pages per source)
INSERT INTO public.source_pages (id, source_id, page_no, extracted_text)
SELECT
  gen_random_uuid(),
  s.id,
  p,
  format('Page %s of %s. Relational normalization eliminates update anomalies by decomposing tables into Third Normal Form (3NF). B-tree and GIN indexes accelerate selective queries while row-level security enforces multi-tenant isolation.', p, s.filename)
FROM public.sources s
CROSS JOIN generate_series(1, 12) AS p;

-- 7. 12,000 source_chunks (for RAG indexing & emerging tech benchmarks)
WITH pages AS (
  SELECT id, source_id, page_no, row_number() OVER (ORDER BY source_id, page_no) AS prn
  FROM public.source_pages
)
INSERT INTO public.source_chunks (id, source_id, page_no, chunk_index, content, char_start, char_end)
SELECT
  gen_random_uuid(),
  p.source_id,
  p.page_no,
  k,
  format('Chunk %s-%s: %s. Key database principle: %s ensures ACID atomicity and deterministic query execution across distributed replicas and star-schema data warehouses.',
    p.prn, k,
    (ARRAY['Normalization', 'Write-Ahead Logging', 'Row-Level Security', 'Inverted Indexing',
           'Star Schema ETL', 'Spaced Repetition', 'Semantic Grounding', 'Append-Only Auditing'])[1 + ((p.prn + k) % 8)],
    (ARRAY['Two-Phase Locking', 'MVCC Snapshot Isolation', 'GIN Trigram Search', 'BRIN Block Range',
           'FSRS Stability Decay', 'Cosine Vector Similarity', 'Idempotent Sync', 'Materialized Views'])[1 + ((p.prn * 3 + k) % 8)]),
  k * 200,
  (k + 1) * 200
FROM pages p
CROSS JOIN generate_series(1, 8) AS k
LIMIT 12000;

-- 8. 160 quizzes (4 per subject)
WITH subj AS (SELECT id, owner_id, row_number() OVER (ORDER BY created_at, id) AS srn FROM public.subjects)
INSERT INTO public.quizzes (id, subject_id, owner_id, title, description, format_version)
SELECT
  gen_random_uuid(),
  s.id,
  s.owner_id,
  format('Assessment %s.%s', s.srn, qn),
  'Synthetic benchmark assessment',
  2
FROM subj s
CROSS JOIN generate_series(1, 4) AS qn;

-- 9. 320 quiz_sections (2 per quiz)
INSERT INTO public.quiz_sections (id, quiz_id, title, sort_order)
SELECT
  gen_random_uuid(),
  q.id,
  format('Section %s', sn),
  sn
FROM public.quizzes q
CROSS JOIN generate_series(1, 2) AS sn;

-- 10. 480 aqg_runs across versions v14..v17
WITH qz AS (SELECT id, owner_id, row_number() OVER (ORDER BY created_at, id) AS qrn FROM public.quizzes)
INSERT INTO public.aqg_runs (id, quiz_id, user_id, generation_version, provider, model_id, prompt_template_version, generated_count, verified_count, latency_ms, status, created_at)
SELECT
  gen_random_uuid(),
  qz.id,
  qz.owner_id,
  (ARRAY['v14','v15','v16','v17'])[1 + (g % 4)],
  CASE WHEN g % 3 = 0 THEN 'webgpu' ELSE 'ollama' END,
  CASE WHEN g % 3 = 0 THEN 'Qwen2.5-1.5B-Instruct' ELSE 'qwen3:4b' END,
  format('tpl-%s', 1 + (g % 4)),
  10,
  5 + (g % 5),
  650 + ((g * 37) % 1800),
  'ok',
  timestamptz '2026-06-01 10:00:00+08' + (g || ' hours')::interval
FROM generate_series(1, 480) AS g
JOIN qz ON qz.qrn = 1 + ((g - 1) % 160);

-- 11. 3,200 questions (20 per quiz)
WITH sec AS (
  SELECT qs.id AS section_id, qs.quiz_id, q.subject_id,
         row_number() OVER (ORDER BY qs.quiz_id, qs.sort_order) AS srn
  FROM public.quiz_sections qs
  JOIN public.quizzes q ON q.id = qs.quiz_id
),
src AS (
  SELECT id AS source_id, subject_id,
         row_number() OVER (PARTITION BY subject_id ORDER BY id) AS rn
  FROM public.sources
)
INSERT INTO public.questions (id, quiz_id, section_id, source_id, sort_order, source_page, target_term,
  source_snippet, question_snippet, answer_snippet, tier, definition_type, verification_status, verify_tier)
SELECT
  gen_random_uuid(),
  s.quiz_id,
  s.section_id,
  src.source_id,
  qn,
  1 + (qn % 12),
  format('Term_%s_%s', s.srn, qn),
  'Normalization eliminates transitive dependencies in relational schemas.',
  'Which normal form eliminates transitive dependencies in relational schemas?',
  'Third Normal Form (3NF)',
  (1 + (qn % 3))::smallint,
  CASE WHEN qn % 2 = 0 THEN 'new' ELSE 'extension' END,
  CASE WHEN qn % 5 = 0 THEN 'unverified' ELSE 'verified' END,
  CASE WHEN qn % 5 = 0 THEN 3 ELSE 1 END
FROM sec s
JOIN src ON src.subject_id = s.subject_id AND src.rn = 1
CROSS JOIN generate_series(1, 10) AS qn;

-- 12. 6,400 question_variants (2 per question) + 6,400 quiz_secrets.variant_answer_keys
INSERT INTO public.question_variants (id, question_id, variant_type, stem_style, question_text, choices, is_default, sort_order)
SELECT
  gen_random_uuid(),
  q.id,
  'mcq',
  CASE WHEN v = 1 THEN 'interrogative' ELSE 'blank' END,
  CASE WHEN v = 1
    THEN format('What concept is defined by %s?', q.target_term)
    ELSE format('_____ is defined by %s.', q.target_term) END,
  jsonb_build_array('Third Normal Form (3NF)', 'First Normal Form (1NF)', 'Cartesian Product', 'Sequential Scan'),
  (v = 1),
  v - 1
FROM public.questions q
CROSS JOIN generate_series(1, 2) AS v;

INSERT INTO quiz_secrets.variant_answer_keys (variant_id, correct_answer_index)
SELECT id, 0 FROM public.question_variants
ON CONFLICT (variant_id) DO NOTHING;

-- 13. 3,200 question_nlp_variables
WITH ar AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS arn FROM public.aqg_runs),
     qu AS (SELECT id, target_term, row_number() OVER (ORDER BY created_at, id) AS qrn FROM public.questions)
INSERT INTO public.question_nlp_variables (id, question_id, aqg_run_id, subject_phrase, verb_predicate, object_complement, discourse_relation, entity_type, salience_score)
SELECT
  gen_random_uuid(),
  qu.id,
  ar.id,
  qu.target_term,
  'eliminates',
  'transitive dependencies',
  'definition',
  'concept',
  0.8450
FROM qu
JOIN ar ON ar.arn = 1 + ((qu.qrn - 1) % 480);

-- 14. 2,400 quiz_sessions across 450 users and 160 quizzes (spanning 2026-06-01 to 2026-12-04)
WITH usr AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS urn FROM public.profiles),
     qz  AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS qrn FROM public.quizzes)
INSERT INTO public.quiz_sessions (id, user_id, quiz_id, mode, exam_level, score, accuracy, elapsed_seconds, completed_at, created_at)
SELECT
  gen_random_uuid(),
  u.id,
  q.id,
  'normal',
  (1 + (g % 4))::smallint,
  (12 + (g % 9))::numeric,
  round((0.55 + ((g % 40) * 0.01))::numeric, 4),
  180 + (g % 600),
  timestamptz '2026-06-01 08:00:00+08' + ((g % 186) || ' days')::interval + ((g % 12) || ' hours')::interval,
  timestamptz '2026-06-01 07:50:00+08' + ((g % 186) || ' days')::interval + ((g % 12) || ' hours')::interval
FROM generate_series(1, 2400) AS g
JOIN usr u ON u.urn = 1 + ((g - 1) % 450)
JOIN qz  q ON q.qrn = 1 + ((g - 1) % 160);

-- 15. 48,000 question_attempts (20 per session, chronologically ordered for BRIN correlation)
WITH sess AS (
  SELECT id, user_id, quiz_id, exam_level, created_at,
         row_number() OVER (ORDER BY created_at, id) AS srn
  FROM public.quiz_sessions
),
qq AS (
  SELECT q.id AS question_id, q.quiz_id, q.tier, v.id AS variant_id,
         row_number() OVER (PARTITION BY q.quiz_id ORDER BY q.sort_order, q.id) AS qidx
  FROM public.questions q
  JOIN public.question_variants v ON v.question_id = q.id AND v.is_default = true
)
INSERT INTO public.question_attempts (id, session_id, user_id, question_id, variant_id, mode, exam_level, tier, submitted_payload, is_correct, is_skipped, time_ms, attempted_at)
SELECT
  gen_random_uuid(),
  s.id,
  s.user_id,
  qq.question_id,
  qq.variant_id,
  'normal',
  s.exam_level,
  qq.tier,
  jsonb_build_object('selected_index', CASE WHEN (s.srn + qq.qidx) % 4 = 0 THEN 1 ELSE 0 END),
  ((s.srn + qq.qidx) % 4 <> 0),
  false,
  1200 + (((s.srn * 17) + qq.qidx * 131) % 8500),
  s.created_at + (qq.qidx || ' seconds')::interval
FROM sess s
JOIN qq ON qq.quiz_id = s.quiz_id
ORDER BY s.created_at, qq.qidx
ON CONFLICT (session_id, question_id) DO NOTHING;

-- 16. 12,000 user_question_mastery rows
INSERT INTO public.user_question_mastery (user_id, question_id, times_seen, times_correct, times_wrong, times_skipped, total_time_ms, fsrs_stability, fsrs_difficulty, fsrs_reps, fsrs_lapses, next_review_at, suggest_retire, last_attempt_at)
SELECT
  user_id,
  question_id,
  count(*)::int,
  count(*) FILTER (WHERE is_correct)::int,
  count(*) FILTER (WHERE NOT is_correct AND NOT is_skipped)::int,
  count(*) FILTER (WHERE is_skipped)::int,
  sum(COALESCE(time_ms, 0))::bigint,
  LEAST(365.0, 1.0 + count(*) FILTER (WHERE is_correct) * 2.1)::numeric(8,3),
  5.000,
  count(*) FILTER (WHERE is_correct)::int,
  count(*) FILTER (WHERE NOT is_correct)::int,
  max(attempted_at) + interval '3 days',
  (count(*) FILTER (WHERE is_correct) >= 3),
  max(attempted_at)
FROM public.question_attempts
GROUP BY user_id, question_id
LIMIT 12000
ON CONFLICT (user_id, question_id) DO NOTHING;

-- 17. 8,000 feature_event_outbox rows
WITH usr AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS urn FROM public.profiles),
     subj AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS srn FROM public.subjects)
INSERT INTO public.feature_event_outbox (id, user_id, subject_id, event_name, route, payload, created_at)
SELECT
  gen_random_uuid(),
  u.id,
  s.id,
  (ARRAY['quiz_started','question_answered','aqg_generated','source_uploaded','fsrs_reviewed','quiz_exported'])[1 + (g % 6)],
  (ARRAY['/taker.html','/taker.html','/maker.html','/repo.html','/taker.html','/repo.html'])[1 + (g % 6)],
  jsonb_build_object('seq', g),
  timestamptz '2026-06-01 08:00:00+08' + ((g % 186) || ' days')::interval + ((g % 86400) || ' seconds')::interval
FROM generate_series(1, 8000) AS g
JOIN usr  u ON u.urn = 1 + ((g - 1) % 450)
JOIN subj s ON s.srn = 1 + ((g - 1) % 40);

-- 18. 8,000 audit_logs rows (matching historical actions)
WITH usr AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS urn FROM public.profiles)
INSERT INTO public.audit_logs (id, actor_id, action, entity, entity_id, before_data, after_data, created_at)
SELECT
  gen_random_uuid(),
  u.id,
  (ARRAY['INSERT','UPDATE','INSERT','INSERT'])[1 + (g % 4)],
  (ARRAY['questions','quizzes','subjects','question_attempts'])[1 + (g % 4)],
  gen_random_uuid(),
  CASE WHEN g % 4 = 1 THEN jsonb_build_object('status','unverified') ELSE NULL END,
  jsonb_build_object('status','verified','seq', g),
  timestamptz '2026-06-01 08:00:00+08' + ((g % 186) || ' days')::interval + ((g % 3600) || ' seconds')::interval
FROM generate_series(1, 8000) AS g
JOIN usr u ON u.urn = 1 + ((g - 1) % 450);

-- Re-enable triggers
ALTER TABLE public.subjects ENABLE TRIGGER trg_audit_subjects;
ALTER TABLE public.quizzes ENABLE TRIGGER trg_audit_quizzes;
ALTER TABLE public.questions ENABLE TRIGGER trg_audit_questions;
ALTER TABLE public.question_attempts ENABLE TRIGGER trg_audit_question_attempts;

ANALYZE;
