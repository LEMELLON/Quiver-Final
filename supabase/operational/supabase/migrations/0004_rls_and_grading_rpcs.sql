-- Operational DB (Project 1): RLS Policies, Hybrid RAG Search & Server-Side Grading RPCs
CREATE OR REPLACE FUNCTION public.has_subject_role(p_subject_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.subject_members sm
    WHERE sm.subject_id = p_subject_id
      AND sm.user_id = auth.uid()
      AND sm.role = ANY(p_roles)
  );
$$;

-- Enable RLS across all operational public tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subject_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_figures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.concept_senses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.standalone_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aqg_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_nlp_variables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviewers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviewer_elements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.printable_exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_question_mastery ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_schedule_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_event_outbox ENABLE ROW LEVEL SECURITY;

-- Profiles
CREATE POLICY profiles_select_own ON public.profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE USING (auth.uid() = id);

-- Subjects & Members
CREATE POLICY subjects_select_member ON public.subjects
  FOR SELECT USING (public.has_subject_role(id, ARRAY['owner','editor','viewer']));
CREATE POLICY subjects_insert_auth ON public.subjects
  FOR INSERT WITH CHECK (auth.uid() = owner_id);
CREATE POLICY subjects_update_owner_editor ON public.subjects
  FOR UPDATE USING (public.has_subject_role(id, ARRAY['owner','editor']));
CREATE POLICY subjects_delete_owner ON public.subjects
  FOR DELETE USING (public.has_subject_role(id, ARRAY['owner']));

CREATE POLICY subject_members_select ON public.subject_members
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['owner','editor','viewer']));
CREATE POLICY subject_members_manage_owner ON public.subject_members
  FOR ALL USING (public.has_subject_role(subject_id, ARRAY['owner']));

-- Subject-scoped resources (Topics, Sources, Concept Senses, Quizzes)
CREATE POLICY topics_rw ON public.topics
  FOR ALL USING (public.has_subject_role(subject_id, ARRAY['owner','editor']))
  WITH CHECK (public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY topics_ro ON public.topics
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['viewer']));

CREATE POLICY sources_rw ON public.sources
  FOR ALL USING (public.has_subject_role(subject_id, ARRAY['owner','editor']))
  WITH CHECK (public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY sources_ro ON public.sources
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['viewer']));

CREATE POLICY source_pages_rw ON public.source_pages
  FOR ALL USING (EXISTS (SELECT 1 FROM public.sources s WHERE s.id = source_id AND public.has_subject_role(s.subject_id, ARRAY['owner','editor'])));
CREATE POLICY source_pages_ro ON public.source_pages
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.sources s WHERE s.id = source_id AND public.has_subject_role(s.subject_id, ARRAY['viewer'])));

CREATE POLICY source_figures_rw ON public.source_figures
  FOR ALL USING (EXISTS (SELECT 1 FROM public.sources s WHERE s.id = source_id AND public.has_subject_role(s.subject_id, ARRAY['owner','editor'])));
CREATE POLICY source_figures_ro ON public.source_figures
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.sources s WHERE s.id = source_id AND public.has_subject_role(s.subject_id, ARRAY['viewer'])));

CREATE POLICY source_chunks_rw ON public.source_chunks
  FOR ALL USING (EXISTS (SELECT 1 FROM public.sources s WHERE s.id = source_id AND public.has_subject_role(s.subject_id, ARRAY['owner','editor'])));
CREATE POLICY source_chunks_ro ON public.source_chunks
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.sources s WHERE s.id = source_id AND public.has_subject_role(s.subject_id, ARRAY['viewer'])));

CREATE POLICY concept_senses_rw ON public.concept_senses
  FOR ALL USING (public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY concept_senses_ro ON public.concept_senses
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['viewer']));

CREATE POLICY quizzes_rw ON public.quizzes
  FOR ALL USING (public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY quizzes_ro ON public.quizzes
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['viewer']));

CREATE POLICY quiz_sections_rw ON public.quiz_sections
  FOR ALL USING (EXISTS (SELECT 1 FROM public.quizzes q WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])));
CREATE POLICY quiz_sections_ro ON public.quiz_sections
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.quizzes q WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['viewer'])));

CREATE POLICY questions_rw ON public.questions
  FOR ALL USING (EXISTS (SELECT 1 FROM public.quizzes q WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])));
CREATE POLICY questions_ro ON public.questions
  FOR SELECT USING (EXISTS (SELECT 1 FROM public.quizzes q WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['viewer'])));

CREATE POLICY variants_rw ON public.question_variants
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.questions qu JOIN public.quizzes q ON q.id = qu.quiz_id
    WHERE qu.id = question_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  ));
CREATE POLICY variants_ro ON public.question_variants
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.questions qu JOIN public.quizzes q ON q.id = qu.quiz_id
    WHERE qu.id = question_id AND public.has_subject_role(q.subject_id, ARRAY['viewer'])
  ));

-- Personal highlights, reviewers, sessions, mastery & schedule
CREATE POLICY highlights_own ON public.standalone_highlights FOR ALL USING (auth.uid() = user_id);
CREATE POLICY reviewers_rw ON public.reviewers
  FOR ALL USING (auth.uid() = owner_id OR public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY reviewers_ro ON public.reviewers
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['viewer']));
CREATE POLICY reviewer_elements_rw ON public.reviewer_elements
  FOR ALL USING (EXISTS (SELECT 1 FROM public.reviewers r WHERE r.id = reviewer_id AND (r.owner_id = auth.uid() OR public.has_subject_role(r.subject_id, ARRAY['owner','editor']))));

CREATE POLICY quiz_sessions_own ON public.quiz_sessions FOR ALL USING (auth.uid() = user_id);
CREATE POLICY question_attempts_own ON public.question_attempts FOR ALL USING (auth.uid() = user_id);
CREATE POLICY mastery_own ON public.user_question_mastery FOR ALL USING (auth.uid() = user_id);
CREATE POLICY schedule_own ON public.study_schedule_items FOR ALL USING (auth.uid() = user_id);
CREATE POLICY outbox_insert_own ON public.feature_event_outbox FOR INSERT WITH CHECK (auth.uid() = user_id);

-- Live Kahoot Sessions
CREATE POLICY live_sessions_select ON public.live_sessions FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY live_sessions_host ON public.live_sessions FOR ALL USING (auth.uid() = host_user_id);
CREATE POLICY live_participants_rw ON public.live_participants FOR ALL USING (auth.uid() IS NOT NULL);

-- Hybrid pgvector + tsvector RAG Search RPC
CREATE OR REPLACE FUNCTION public.match_source_chunks(
  p_source_id uuid,
  p_query_embedding vector(384),
  p_query_text text,
  p_match_count int DEFAULT 8
)
RETURNS TABLE (
  id uuid,
  page_no int,
  content text,
  char_start int,
  char_end int,
  similarity float
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    sc.id,
    sc.page_no,
    sc.content,
    sc.char_start,
    sc.char_end,
    (
      0.7 * (1 - (sc.embedding <=> p_query_embedding)) +
      0.3 * LEAST(1.0, ts_rank_cd(sc.fts, websearch_to_tsquery('english', COALESCE(p_query_text, ''))))
    )::float AS similarity
  FROM public.source_chunks sc
  WHERE sc.source_id = p_source_id
    AND sc.embedding IS NOT NULL
  ORDER BY similarity DESC
  LIMIT p_match_count;
$$;

-- Owner/Editor RPC to store answer keys inside quiz_secrets
CREATE OR REPLACE FUNCTION public.upsert_variant_answer_key(
  p_variant_id uuid,
  p_correct_answer_index int DEFAULT NULL,
  p_correct_answer_indices int[] DEFAULT NULL,
  p_expected_text_answers text[] DEFAULT NULL,
  p_grading_rubric text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
DECLARE
  v_subject_id uuid;
BEGIN
  SELECT q.subject_id INTO v_subject_id
  FROM public.question_variants qv
  JOIN public.questions qu ON qu.id = qv.question_id
  JOIN public.quizzes q ON q.id = qu.quiz_id
  WHERE qv.id = p_variant_id;

  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor']) THEN
    RAISE EXCEPTION 'forbidden: editor or owner role required';
  END IF;

  INSERT INTO quiz_secrets.variant_answer_keys (
    variant_id, correct_answer_index, correct_answer_indices, expected_text_answers, grading_rubric, updated_at
  )
  VALUES (
    p_variant_id, p_correct_answer_index, p_correct_answer_indices, p_expected_text_answers, p_grading_rubric, now()
  )
  ON CONFLICT (variant_id) DO UPDATE SET
    correct_answer_index = EXCLUDED.correct_answer_index,
    correct_answer_indices = EXCLUDED.correct_answer_indices,
    expected_text_answers = EXCLUDED.expected_text_answers,
    grading_rubric = EXCLUDED.grading_rubric,
    updated_at = now();
END;
$$;

-- Server-side Grading + FSRS Mastery Update RPC
CREATE OR REPLACE FUNCTION public.grade_attempt(
  p_session_id uuid,
  p_question_id uuid,
  p_variant_id uuid,
  p_mode text,
  p_exam_level smallint DEFAULT NULL,
  p_selected_index int DEFAULT NULL,
  p_selected_indices int[] DEFAULT NULL,
  p_text_answer text DEFAULT NULL,
  p_is_skipped boolean DEFAULT false,
  p_time_ms int DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_session_owner uuid;
  v_variant_type text;
  v_tier smallint;
  v_q_snippet text;
  v_a_snippet text;
  v_source_page int;
  v_key quiz_secrets.variant_answer_keys%ROWTYPE;
  v_is_correct boolean := false;
  v_norm_submitted text[];
  v_norm_expected text[];
  v_rigorous boolean;
  v_prev public.user_question_mastery%ROWTYPE;
  v_new_stability numeric(8,3);
  v_new_reps int;
  v_next_review timestamptz;
  v_suggest_retire boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  SELECT user_id INTO v_session_owner FROM public.quiz_sessions WHERE id = p_session_id;
  IF v_session_owner IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden: session does not belong to caller';
  END IF;

  SELECT qv.variant_type, qu.tier, qu.question_snippet, qu.answer_snippet, qu.source_page
  INTO v_variant_type, v_tier, v_q_snippet, v_a_snippet, v_source_page
  FROM public.question_variants qv
  JOIN public.questions qu ON qu.id = qv.question_id
  WHERE qv.id = p_variant_id AND qu.id = p_question_id;

  SELECT * INTO v_key FROM quiz_secrets.variant_answer_keys WHERE variant_id = p_variant_id;

  IF NOT p_is_skipped THEN
    IF v_variant_type IN ('mcq', 'true_false', 'situational') THEN
      v_is_correct := (p_selected_index IS NOT NULL AND p_selected_index = v_key.correct_answer_index);
    ELSIF v_variant_type = 'checkbox' THEN
      SELECT array_agg(x ORDER BY x) INTO v_norm_submitted FROM unnest(COALESCE(p_selected_indices, '{}')) AS x;
      SELECT array_agg(x ORDER BY x) INTO v_norm_expected FROM unnest(COALESCE(v_key.correct_answer_indices, '{}')) AS x;
      v_is_correct := (v_norm_submitted IS NOT DISTINCT FROM v_norm_expected AND COALESCE(array_length(v_norm_expected, 1), 0) > 0);
    ELSIF v_variant_type = 'sentence' THEN
      v_is_correct := EXISTS (
        SELECT 1 FROM unnest(COALESCE(v_key.expected_text_answers, '{}')) AS exp
        WHERE lower(trim(COALESCE(p_text_answer, ''))) = lower(trim(exp))
      );
    END IF;
  END IF;

  INSERT INTO public.question_attempts (
    session_id, user_id, question_id, variant_id, mode, exam_level, tier,
    submitted_payload, is_correct, is_skipped, time_ms
  ) VALUES (
    p_session_id, v_uid, p_question_id, p_variant_id, p_mode, p_exam_level, v_tier,
    jsonb_build_object('selected_index', p_selected_index, 'selected_indices', p_selected_indices, 'text_answer', p_text_answer),
    v_is_correct, p_is_skipped, p_time_ms
  );

  -- Mode-rigor guard: Exam Level 1 familiarization never marks mastery or retirement
  v_rigorous := NOT (p_mode = 'tiered' AND COALESCE(p_exam_level, 2) = 1);

  SELECT * INTO v_prev FROM public.user_question_mastery WHERE user_id = v_uid AND question_id = p_question_id;
  v_new_reps := COALESCE(v_prev.fsrs_reps, 0) + CASE WHEN v_is_correct AND v_rigorous THEN 1 ELSE 0 END;
  v_new_stability := CASE
    WHEN NOT v_rigorous THEN COALESCE(v_prev.fsrs_stability, 1.0)
    WHEN v_is_correct THEN LEAST(365.0, COALESCE(v_prev.fsrs_stability, 1.0) * 2.1)
    ELSE GREATEST(0.5, COALESCE(v_prev.fsrs_stability, 1.0) * 0.5)
  END;
  v_next_review := now() + make_interval(days => GREATEST(1, round(v_new_stability)::int));
  v_suggest_retire := (v_rigorous AND v_new_reps >= 3 AND v_new_stability >= 21.0);

  INSERT INTO public.user_question_mastery (
    user_id, question_id, times_seen, times_correct, times_wrong, times_skipped,
    total_time_ms, fsrs_stability, fsrs_reps, fsrs_lapses, next_review_at, suggest_retire, last_attempt_at
  ) VALUES (
    v_uid, p_question_id, 1,
    CASE WHEN v_is_correct THEN 1 ELSE 0 END,
    CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    CASE WHEN p_is_skipped THEN 1 ELSE 0 END,
    COALESCE(p_time_ms, 0), v_new_stability, v_new_reps,
    CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    v_next_review, v_suggest_retire, now()
  )
  ON CONFLICT (user_id, question_id) DO UPDATE SET
    times_seen = public.user_question_mastery.times_seen + 1,
    times_correct = public.user_question_mastery.times_correct + CASE WHEN v_is_correct THEN 1 ELSE 0 END,
    times_wrong = public.user_question_mastery.times_wrong + CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    times_skipped = public.user_question_mastery.times_skipped + CASE WHEN p_is_skipped THEN 1 ELSE 0 END,
    total_time_ms = public.user_question_mastery.total_time_ms + COALESCE(p_time_ms, 0),
    fsrs_stability = v_new_stability,
    fsrs_reps = v_new_reps,
    fsrs_lapses = public.user_question_mastery.fsrs_lapses + CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    next_review_at = v_next_review,
    suggest_retire = v_suggest_retire,
    last_attempt_at = now();

  RETURN jsonb_build_object(
    'is_correct', v_is_correct,
    'question_snippet', v_q_snippet,
    'answer_snippet', v_a_snippet,
    'source_page', v_source_page,
    'next_review_at', v_next_review,
    'suggest_retire', v_suggest_retire
  );
END;
$$;
