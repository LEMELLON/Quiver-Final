-- M7: remove live multiplayer Kahoot (and its streak scoring, which only lived in live_participants.current_streak),
-- add server-driven Exam Levels L1-L4, suggest_exam_level, get_question_stats, multi-section sessions.
-- Level/section scope always come from the stored quiz_sessions row, never from a client claim.

-- ===== 1. Drop live Kahoot =====
-- Dropping the tables removes their policies, indexes, FKs and supabase_realtime publication membership.
-- Old kahoot_live quiz_sessions rows are kept (the mode CHECK still allows the value; nothing can create new ones).
ALTER TABLE public.quiz_sessions DROP COLUMN IF EXISTS live_session_id;
DROP TABLE IF EXISTS public.live_participants CASCADE;
DROP TABLE IF EXISTS public.live_sessions CASCADE;
DROP FUNCTION IF EXISTS public.create_live_session(uuid, int);
DROP FUNCTION IF EXISTS public.join_live_session(text, text);
DROP FUNCTION IF EXISTS public.advance_live_session(uuid);
DROP FUNCTION IF EXISTS public.get_live_question(uuid);
DROP FUNCTION IF EXISTS public.submit_live_answer(uuid, int);
DROP FUNCTION IF EXISTS public.is_live_member(uuid);
DROP FUNCTION IF EXISTS public.live_question_order(uuid);

-- ===== 2. Sessions may cover several sections (lessons) =====
ALTER TABLE public.quiz_sessions ADD COLUMN IF NOT EXISTS section_ids uuid[];

-- Exam level (1-4) now belongs to mode 'normal'; tiered (T1-T3 by question tier) leaves it NULL.
DROP FUNCTION IF EXISTS public.start_quiz_session(uuid, text, smallint);
CREATE FUNCTION public.start_quiz_session(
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
  IF p_mode IS NULL OR p_mode NOT IN ('normal', 'tiered', 'kahoot_solo', 'flashcard', 'qr_exam') THEN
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

-- ===== 3. get_taker_quiz: level-aware =====
-- Without p_session_id: unchanged output (all questions, default variants, identity choice_order).
-- With the caller's session: scoped to session.section_ids and shaped by session.exam_level:
--   L1 correct choice(s) first | L2 choices shuffled | L3 + questions shuffled | L4 = L3 + a rephrased variant
-- (a non-default variant of the same variant_type as the default) when one exists.
-- Shuffles are deterministic per session (md5), so a page reload shows the same order.
-- variant.choices is in presented order; variant.choice_order[i] is the ORIGINAL index of choices[i]
-- and is what the client must submit to grade_attempt. Array order of "questions" is the presented order.
DROP FUNCTION IF EXISTS public.get_taker_quiz(uuid);
CREATE FUNCTION public.get_taker_quiz(p_quiz_id uuid, p_session_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
DECLARE
  v_quiz public.quizzes%ROWTYPE;
  v_sess public.quiz_sessions%ROWTYPE;
  v_level smallint;
  v_sections uuid[];
BEGIN
  SELECT * INTO v_quiz FROM public.quizzes WHERE id = p_quiz_id;
  IF NOT FOUND OR NOT public.has_subject_role(v_quiz.subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_sess FROM public.quiz_sessions
    WHERE id = p_session_id AND user_id = auth.uid() AND quiz_id = p_quiz_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'forbidden';
    END IF;
    v_level := v_sess.exam_level;
    v_sections := v_sess.section_ids;
  END IF;

  RETURN jsonb_build_object(
    'quiz', jsonb_build_object('id', v_quiz.id, 'title', v_quiz.title,
                               'description', v_quiz.description, 'subject_id', v_quiz.subject_id),
    'sections', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title,
                                          'description', s.description, 'sort_order', s.sort_order)
                       ORDER BY s.sort_order, s.created_at)
      FROM public.quiz_sections s
      WHERE s.quiz_id = p_quiz_id AND (v_sections IS NULL OR s.id = ANY(v_sections))), '[]'::jsonb),
    'questions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', qu.id, 'section_id', qu.section_id, 'position', o."position",
        'tier', qu.tier, 'source_page', qu.source_page,
        'variant', jsonb_build_object('id', v.id, 'variant_type', v.variant_type,
                                      'stem_style', v.stem_style, 'question_text', v.question_text,
                                      'choices', c.choices, 'choice_order', to_jsonb(c.ord))
      ) ORDER BY CASE WHEN v_level >= 3 THEN md5(p_session_id::text || qu.id::text) END, o."position")
      FROM public.quiz_question_order(p_quiz_id) o
      JOIN public.questions qu ON qu.id = o.question_id
      JOIN public.question_variants dv ON dv.id = public.default_variant_id(qu.id)
      JOIN public.question_variants v ON v.id = COALESCE((
        SELECT r.id FROM public.question_variants r
        WHERE v_level = 4 AND r.question_id = qu.id AND r.id <> dv.id AND r.variant_type = dv.variant_type
        ORDER BY md5(p_session_id::text || r.id::text) LIMIT 1), dv.id)
      LEFT JOIN quiz_secrets.variant_answer_keys k ON k.variant_id = v.id
      CROSS JOIN LATERAL (
        SELECT s.ord,
               CASE WHEN cardinality(s.ord) = 0 THEN v.choices
                    ELSE (SELECT jsonb_agg(v.choices -> x ORDER BY n) FROM unnest(s.ord) WITH ORDINALITY u(x, n))
               END AS choices
        FROM (
          SELECT COALESCE(array_agg(i ORDER BY
                   COALESCE(v_level = 1 AND i = ANY(CASE WHEN v.variant_type = 'checkbox'
                                                         THEN k.correct_answer_indices
                                                         ELSE ARRAY[k.correct_answer_index] END), false) DESC,
                   CASE WHEN v_level >= 2 THEN md5(p_session_id::text || v.id::text || i::text) END,
                   i), '{}'::int[]) AS ord
          FROM generate_series(0, CASE WHEN jsonb_typeof(v.choices) = 'array'
                                       THEN jsonb_array_length(v.choices) - 1 ELSE -1 END) AS i
        ) s
      ) c
      WHERE v_sections IS NULL OR qu.section_id = ANY(v_sections)), '[]'::jsonb)
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_taker_quiz(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_taker_quiz(uuid, uuid) TO authenticated;

-- ===== 4. suggest_exam_level =====
-- Accuracy over the caller's answered (non-skipped, non-flashcard) attempts on the quiz (or the given sections).
-- Level-1 practice attempts are excluded: L1 lists the correct choice first, so they would inflate accuracy.
DROP FUNCTION IF EXISTS public.suggest_exam_level(uuid, uuid[]);
CREATE FUNCTION public.suggest_exam_level(p_quiz_id uuid, p_section_ids uuid[] DEFAULT NULL)
RETURNS smallint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_l2 CONSTANT numeric := 0.50;  -- accuracy thresholds: <50% L1, <70% L2, <85% L3, else L4
  c_l3 CONSTANT numeric := 0.70;
  c_l4 CONSTANT numeric := 0.85;
  v_subject_id uuid;
  v_sections uuid[] := NULLIF(p_section_ids, '{}');
  v_answered int;
  v_acc numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  SELECT subject_id INTO v_subject_id FROM public.quizzes WHERE id = p_quiz_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT count(*), avg(a.is_correct::int)
  INTO v_answered, v_acc
  FROM public.question_attempts a
  JOIN public.questions qu ON qu.id = a.question_id
  JOIN public.quiz_sessions s ON s.id = a.session_id
  WHERE a.user_id = auth.uid() AND qu.quiz_id = p_quiz_id
    AND s.exam_level IS DISTINCT FROM 1
    AND NOT a.is_skipped AND a.mode <> 'flashcard'
    AND (v_sections IS NULL OR qu.section_id = ANY(v_sections));

  RETURN CASE WHEN v_answered = 0 OR v_acc < c_l2 THEN 1
              WHEN v_acc < c_l3 THEN 2
              WHEN v_acc < c_l4 THEN 3
              ELSE 4 END;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.suggest_exam_level(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_exam_level(uuid, uuid[]) TO authenticated;

-- ===== 5. get_question_stats =====
-- One row per quiz question for the caller, from question_attempts (time_ms already exists and grade_attempt
-- already takes p_time_ms). Includes practice (L1) attempts. Unseen questions get zeros / nulls.
DROP FUNCTION IF EXISTS public.get_question_stats(uuid);
CREATE FUNCTION public.get_question_stats(p_quiz_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_subject_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  SELECT subject_id INTO v_subject_id FROM public.quizzes WHERE id = p_quiz_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'question_id', o.question_id,
      'seen', COALESCE(s.seen, 0),
      'correct', COALESCE(s.correct, 0),
      'wrong', COALESCE(s.wrong, 0),
      'skipped', COALESCE(s.skipped, 0),
      'total_time_ms', COALESCE(s.total_time_ms, 0),
      'avg_time_ms', s.avg_time_ms,
      'last_result', s.last_result,
      'last_attempt_at', s.last_attempt_at
    ) ORDER BY o."position")
    FROM public.quiz_question_order(p_quiz_id) o
    LEFT JOIN (
      SELECT a.question_id,
             count(*)::int AS seen,
             (count(*) FILTER (WHERE a.is_correct))::int AS correct,
             (count(*) FILTER (WHERE NOT a.is_correct AND NOT a.is_skipped))::int AS wrong,
             (count(*) FILTER (WHERE a.is_skipped))::int AS skipped,
             COALESCE(sum(a.time_ms), 0)::bigint AS total_time_ms,
             round(avg(a.time_ms))::int AS avg_time_ms,
             (array_agg(CASE WHEN a.is_skipped THEN 'skipped' WHEN a.is_correct THEN 'correct' ELSE 'wrong' END
                        ORDER BY a.attempted_at DESC))[1] AS last_result,
             max(a.attempted_at) AS last_attempt_at
      FROM public.question_attempts a
      WHERE a.user_id = auth.uid()
      GROUP BY a.question_id
    ) s ON s.question_id = o.question_id
  ), '[]'::jsonb);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.get_question_stats(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_question_stats(uuid) TO authenticated;

-- ===== 6. grade_attempt / reveal_answer without the live branch (same signatures) =====
-- grade_attempt: p_time_ms is already stored in question_attempts.time_ms. Level-1 sessions skip mastery/FSRS
-- entirely. Sessions with section_ids reject questions outside those sections.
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

  -- p_mode / p_exam_level are kept for signature compatibility only. They are client-controlled, so
  -- mode and exam level come from the session row (otherwise a client could claim 'tiered' level 1 to dodge FSRS).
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
  -- Only the variant get_taker_quiz serves may be graded (else a client could pick the easiest variant).
  -- qr_exam: the variant must be one frozen in a printable exam layout for this question (may be non-default).
  -- shortcut: sessions don't record their exam, so any exam layout containing it passes; add exam_id to the session to tighten.
  IF v_session.mode = 'qr_exam' THEN
    IF NOT EXISTS (
         SELECT 1 FROM public.printable_exams pe,
                jsonb_array_elements(pe.answer_sheet_layout->'items') AS it
         WHERE it->>'question_id' = p_question_id::text
           AND it->>'variant_id' = p_variant_id::text) THEN
      RAISE EXCEPTION 'invalid variant';
    END IF;
  ELSIF p_variant_id <> public.default_variant_id(p_question_id)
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

  -- Exam Level 1 is practice (correct choice listed first): no mastery/FSRS write at all. Level comes from the session.
  IF v_session.exam_level = 1 THEN
    RETURN jsonb_build_object(
      'is_correct', v_is_correct,
      'question_snippet', v_q_snippet,
      'answer_snippet', v_a_snippet,
      'source_page', v_source_page,
      'next_review_at', NULL,
      'suggest_retire', false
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
    'suggest_retire', v_suggest_retire
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reveal_answer(p_session_id uuid, p_question_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
DECLARE
  v_session public.quiz_sessions%ROWTYPE;
  v_subject_id uuid;
  v_q public.questions%ROWTYPE;
  v_var public.question_variants%ROWTYPE;
  v_key quiz_secrets.variant_answer_keys%ROWTYPE;
  v_text text;
BEGIN
  SELECT * INTO v_session FROM public.quiz_sessions WHERE id = p_session_id;
  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM auth.uid() OR v_session.mode <> 'flashcard' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT subject_id INTO v_subject_id FROM public.quizzes WHERE id = v_session.quiz_id;
  IF NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT * INTO v_q FROM public.questions WHERE id = p_question_id AND quiz_id = v_session.quiz_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid question';
  END IF;

  SELECT * INTO v_var FROM public.question_variants WHERE id = public.default_variant_id(p_question_id);
  SELECT * INTO v_key FROM quiz_secrets.variant_answer_keys WHERE variant_id = v_var.id;

  v_text := CASE
    WHEN v_var.variant_type IN ('mcq', 'true_false', 'situational')
      THEN v_var.choices ->> v_key.correct_answer_index
    WHEN v_var.variant_type = 'checkbox'
      THEN (SELECT string_agg(v_var.choices ->> i, ', ' ORDER BY i) FROM unnest(COALESCE(v_key.correct_answer_indices, '{}')) AS i)
    WHEN v_var.variant_type = 'sentence'
      THEN v_key.expected_text_answers[1]
  END;

  RETURN jsonb_build_object('answer_text', v_text, 'answer_snippet', v_q.answer_snippet, 'source_page', v_q.source_page);
END;
$$;
