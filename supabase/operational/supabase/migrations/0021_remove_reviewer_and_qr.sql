-- Remove FF3 Reviewer Studio, Printable QR Exams, and Scan QR OMR flow.
-- Note: standalone_highlights is preserved because Quiz Maker's highlighter still uses it.
-- Historical quiz_sessions rows are preserved; start_quiz_session and grade_attempt drop 'qr_exam'.

-- ===== 1. Drop Printable Exam / QR RPCs =====
DROP FUNCTION IF EXISTS public.create_printable_exam(uuid, uuid, uuid[]);
DROP FUNCTION IF EXISTS public.get_printable_exam(uuid);
DROP FUNCTION IF EXISTS public.exam_items_hash(uuid, uuid[]);

-- ===== 2. Drop Reviewer & Printable Exam Tables =====
DROP TABLE IF EXISTS public.printable_exams CASCADE;
DROP TABLE IF EXISTS public.reviewer_elements CASCADE;
DROP TABLE IF EXISTS public.reviewers CASCADE;

-- ===== 3. Remove 'qr_exam' from start_quiz_session =====
CREATE OR REPLACE FUNCTION public.start_quiz_session(
  p_quiz_id uuid, p_mode text, p_exam_level smallint DEFAULT NULL, p_section_ids uuid[] DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject_id uuid;
  v_sections uuid[] := NULLIF(p_section_ids, '{}');
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('normal', 'tiered', 'kahoot_solo', 'flashcard') THEN
    RAISE EXCEPTION 'invalid mode';
  END IF;
  IF p_exam_level IS NOT NULL AND (p_mode <> 'normal' OR p_exam_level NOT BETWEEN 1 AND 4) THEN
    RAISE EXCEPTION 'invalid exam level';
  END IF;

  SELECT subject_id INTO v_subject_id FROM public.quizzes WHERE id = p_quiz_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF v_sections IS NOT NULL AND (
       SELECT count(*) FROM public.quiz_sections
       WHERE quiz_id = p_quiz_id AND id = ANY(v_sections)) <> (SELECT count(DISTINCT x) FROM unnest(v_sections) x) THEN
    RAISE EXCEPTION 'invalid sections';
  END IF;

  INSERT INTO public.quiz_sessions (user_id, quiz_id, mode, exam_level, section_ids)
  VALUES (v_uid, p_quiz_id, p_mode, p_exam_level, v_sections)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.start_quiz_session(uuid, text, smallint, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_quiz_session(uuid, text, smallint, uuid[]) TO authenticated;

-- ===== 4. Remove printable_exams / qr_exam branch from grade_attempt =====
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
  p_time_ms int DEFAULT NULL,
  p_self_correct boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_session public.quiz_sessions%ROWTYPE;
  v_subject_id uuid;
  v_variant_type text;
  v_tier smallint;
  v_q_snippet text;
  v_a_snippet text;
  v_source_page int;
  v_key quiz_secrets.variant_answer_keys%ROWTYPE;
  v_is_correct boolean := false;
  v_norm_submitted int[];
  v_norm_expected int[];
  v_prev public.user_question_mastery%ROWTYPE;
  v_new_stability numeric(8,3);
  v_new_reps int;
  v_next_review timestamptz;
  v_suggest_retire boolean := false;
  v_time_ms int;
BEGIN
  v_time_ms := LEAST(GREATEST(COALESCE(p_time_ms, 0), 0), 3600000);
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  SELECT * INTO v_session FROM public.quiz_sessions WHERE id = p_session_id;
  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden: session does not belong to caller';
  END IF;

  SELECT q.subject_id INTO v_subject_id FROM public.quizzes q WHERE q.id = v_session.quiz_id;
  IF NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden: not a member of this subject';
  END IF;

  IF p_mode = 'flashcard' AND v_session.mode <> 'flashcard' THEN
    RAISE EXCEPTION 'mode mismatch';
  END IF;

  SELECT qu.tier, qu.question_snippet, qu.answer_snippet, qu.source_page
  INTO v_tier, v_q_snippet, v_a_snippet, v_source_page
  FROM public.questions qu
  WHERE qu.id = p_question_id AND qu.quiz_id = v_session.quiz_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid question';
  END IF;
  IF v_session.section_ids IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.questions qs
       WHERE qs.id = p_question_id AND qs.section_id = ANY(v_session.section_ids)) THEN
    RAISE EXCEPTION 'question is outside the session sections';
  END IF;

  SELECT qv.variant_type INTO v_variant_type
  FROM public.question_variants qv
  WHERE qv.id = p_variant_id AND qv.question_id = p_question_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid variant';
  END IF;

  IF p_variant_id <> public.default_variant_id(p_question_id)
     AND NOT (COALESCE(v_session.exam_level, 0) = 4 AND v_variant_type = (
           SELECT dv.variant_type FROM public.question_variants dv
           WHERE dv.id = public.default_variant_id(p_question_id))) THEN
    RAISE EXCEPTION 'invalid variant';
  END IF;

  IF EXISTS (SELECT 1 FROM public.question_attempts
             WHERE session_id = p_session_id AND question_id = p_question_id) THEN
    RAISE EXCEPTION 'already answered';
  END IF;

  SELECT * INTO v_key FROM quiz_secrets.variant_answer_keys WHERE variant_id = p_variant_id;

  IF NOT p_is_skipped THEN
    IF v_session.mode = 'flashcard' THEN
      v_is_correct := COALESCE(p_self_correct, false);
    ELSIF v_variant_type IN ('mcq', 'true_false', 'situational') THEN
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
    p_session_id, v_uid, p_question_id, p_variant_id, v_session.mode, v_session.exam_level, v_tier,
    jsonb_build_object('selected_index', p_selected_index, 'selected_indices', p_selected_indices,
                       'text_answer', p_text_answer, 'self_correct', p_self_correct),
    v_is_correct, p_is_skipped, v_time_ms
  );

  IF v_session.exam_level = 1 THEN
    RETURN jsonb_build_object(
      'is_correct', v_is_correct,
      'question_snippet', v_q_snippet,
      'answer_snippet', v_a_snippet,
      'source_page', v_source_page,
      'next_review_at', NULL,
      'suggest_retire', false,
      'correct_answer_index', v_key.correct_answer_index,
      'correct_answer_indices', v_key.correct_answer_indices,
      'expected_text_answers', v_key.expected_text_answers
    );
  END IF;

  SELECT * INTO v_prev FROM public.user_question_mastery WHERE user_id = v_uid AND question_id = p_question_id;

  v_new_reps := COALESCE(v_prev.fsrs_reps, 0) + CASE WHEN v_is_correct THEN 1 ELSE 0 END;
  v_new_stability := CASE
    WHEN v_is_correct THEN LEAST(365.0, COALESCE(v_prev.fsrs_stability, 1.0) * 2.1)
    ELSE GREATEST(0.5, COALESCE(v_prev.fsrs_stability, 1.0) * 0.5)
  END;
  v_next_review := now() + make_interval(days => GREATEST(1, round(v_new_stability)::int));
  v_suggest_retire := (v_new_reps >= 3 AND v_new_stability >= 21.0);

  INSERT INTO public.user_question_mastery (
    user_id, question_id, times_seen, times_correct, times_wrong, times_skipped,
    total_time_ms, fsrs_stability, fsrs_reps, fsrs_lapses, next_review_at, suggest_retire, last_attempt_at
  ) VALUES (
    v_uid, p_question_id, 1,
    CASE WHEN v_is_correct THEN 1 ELSE 0 END,
    CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    CASE WHEN p_is_skipped THEN 1 ELSE 0 END,
    v_time_ms, v_new_stability, v_new_reps,
    CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    v_next_review, v_suggest_retire, now()
  )
  ON CONFLICT (user_id, question_id) DO UPDATE SET
    times_seen = public.user_question_mastery.times_seen + 1,
    times_correct = public.user_question_mastery.times_correct + CASE WHEN v_is_correct THEN 1 ELSE 0 END,
    times_wrong = public.user_question_mastery.times_wrong + CASE WHEN (NOT v_is_correct AND NOT p_is_skipped) THEN 1 ELSE 0 END,
    times_skipped = public.user_question_mastery.times_skipped + CASE WHEN p_is_skipped THEN 1 ELSE 0 END,
    total_time_ms = public.user_question_mastery.total_time_ms + v_time_ms,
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
    'suggest_retire', v_suggest_retire,
    'correct_answer_index', v_key.correct_answer_index,
    'correct_answer_indices', v_key.correct_answer_indices,
    'expected_text_answers', v_key.expected_text_answers
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.grade_attempt(uuid, uuid, uuid, text, smallint, int, int[], text, boolean, int, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grade_attempt(uuid, uuid, uuid, text, smallint, int, int[], text, boolean, int, boolean) TO authenticated;
