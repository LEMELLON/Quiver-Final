-- M4: taker/live hardening. Closes viewer answer leaks, hardens grade_attempt, adds flashcards, live Kahoot, v2 import.

-- ===== A. Answer-leak fix: viewers no longer read questions/variants/nlp vars via PostgREST =====
DROP POLICY IF EXISTS questions_ro ON public.questions;
DROP POLICY IF EXISTS variants_ro ON public.question_variants;
DROP POLICY IF EXISTS nlp_vars_ro ON public.question_nlp_variables;

-- Internal helpers (definer; not callable by clients, only from other definer fns)
CREATE OR REPLACE FUNCTION public.quiz_question_order(p_quiz_id uuid)
RETURNS TABLE (question_id uuid, "position" int)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT qu.id,
         (row_number() OVER (ORDER BY COALESCE(s.sort_order, -1), qu.sort_order, qu.created_at) - 1)::int
  FROM public.questions qu
  LEFT JOIN public.quiz_sections s ON s.id = qu.section_id
  WHERE qu.quiz_id = p_quiz_id;
$$;

CREATE OR REPLACE FUNCTION public.default_variant_id(p_question_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.question_variants
  WHERE question_id = p_question_id
  ORDER BY is_default DESC, sort_order, created_at
  LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.quiz_question_order(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.default_variant_id(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_taker_quiz(p_quiz_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz public.quizzes%ROWTYPE;
BEGIN
  SELECT * INTO v_quiz FROM public.quizzes WHERE id = p_quiz_id;
  IF NOT FOUND OR NOT public.has_subject_role(v_quiz.subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN jsonb_build_object(
    'quiz', jsonb_build_object('id', v_quiz.id, 'title', v_quiz.title,
                               'description', v_quiz.description, 'subject_id', v_quiz.subject_id),
    'sections', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title,
                                          'description', s.description, 'sort_order', s.sort_order)
                       ORDER BY s.sort_order, s.created_at)
      FROM public.quiz_sections s WHERE s.quiz_id = p_quiz_id), '[]'::jsonb),
    'questions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', qu.id, 'section_id', qu.section_id, 'position', o."position",
        'tier', qu.tier, 'source_page', qu.source_page,
        'variant', jsonb_build_object('id', v.id, 'variant_type', v.variant_type,
                                      'stem_style', v.stem_style, 'question_text', v.question_text,
                                      'choices', v.choices)
      ) ORDER BY o."position")
      FROM public.quiz_question_order(p_quiz_id) o
      JOIN public.questions qu ON qu.id = o.question_id
      JOIN public.question_variants v ON v.id = public.default_variant_id(qu.id)), '[]'::jsonb)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_taker_quiz(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_taker_quiz(uuid) TO authenticated;

-- ===== B. grade_attempt hardening (+ flashcard self-grade) =====
DROP FUNCTION public.grade_attempt(uuid, uuid, uuid, text, smallint, int, int[], text, boolean, int);

CREATE FUNCTION public.grade_attempt(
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

  SELECT * INTO v_session FROM public.quiz_sessions WHERE id = p_session_id;
  IF NOT FOUND OR v_session.user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'forbidden: session does not belong to caller';
  END IF;

  SELECT q.subject_id INTO v_subject_id FROM public.quizzes q WHERE q.id = v_session.quiz_id;
  IF NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden: not a member of this subject';
  END IF;

  -- Self-grading is only legitimate in flashcard sessions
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

  SELECT qv.variant_type INTO v_variant_type
  FROM public.question_variants qv
  WHERE qv.id = p_variant_id AND qv.question_id = p_question_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid variant';
  END IF;

  SELECT * INTO v_key FROM quiz_secrets.variant_answer_keys WHERE variant_id = p_variant_id;

  IF NOT p_is_skipped THEN
    IF p_mode = 'flashcard' THEN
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
    p_session_id, v_uid, p_question_id, p_variant_id, p_mode, p_exam_level, v_tier,
    jsonb_build_object('selected_index', p_selected_index, 'selected_indices', p_selected_indices,
                       'text_answer', p_text_answer, 'self_correct', p_self_correct),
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

REVOKE EXECUTE ON FUNCTION public.grade_attempt(uuid, uuid, uuid, text, smallint, int, int[], text, boolean, int, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.grade_attempt(uuid, uuid, uuid, text, smallint, int, int[], text, boolean, int, boolean) TO authenticated;

-- ===== C. Flashcards + session finish =====
CREATE FUNCTION public.reveal_answer(p_session_id uuid, p_question_id uuid)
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

CREATE FUNCTION public.finish_session(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner uuid;
  v_score int;
  v_attempts int;
  v_answered int;
  v_accuracy numeric(5,4);
  v_elapsed int;
BEGIN
  SELECT user_id INTO v_owner FROM public.quiz_sessions WHERE id = p_session_id;
  IF v_owner IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT count(*) FILTER (WHERE is_correct),
         count(*),
         count(*) FILTER (WHERE NOT is_skipped),
         COALESCE(EXTRACT(EPOCH FROM max(attempted_at) - min(attempted_at))::int, 0)
  INTO v_score, v_attempts, v_answered, v_elapsed
  FROM public.question_attempts WHERE session_id = p_session_id;

  v_accuracy := CASE WHEN v_answered = 0 THEN NULL ELSE round(v_score::numeric / v_answered, 4) END;

  UPDATE public.quiz_sessions
  SET score = v_score, accuracy = v_accuracy, elapsed_seconds = v_elapsed,
      completed_at = COALESCE(completed_at, now())
  WHERE id = p_session_id;

  RETURN jsonb_build_object('score', v_score, 'accuracy', v_accuracy, 'attempts', v_attempts);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reveal_answer(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_answer(uuid, uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.finish_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_session(uuid) TO authenticated;

-- ===== D. Live Kahoot (server-authoritative) =====
ALTER TABLE public.live_sessions ADD COLUMN IF NOT EXISTS question_started_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS uq_live_participants_session_user
  ON public.live_participants (live_session_id, user_id);

-- Host-or-participant check; definer so live_sessions/live_participants policies don't recurse
CREATE FUNCTION public.is_live_member(p_live_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.live_sessions ls
                 WHERE ls.id = p_live_session_id AND ls.host_user_id = auth.uid())
      OR EXISTS (SELECT 1 FROM public.live_participants lp
                 WHERE lp.live_session_id = p_live_session_id AND lp.user_id = auth.uid());
$$;
REVOKE EXECUTE ON FUNCTION public.is_live_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_live_member(uuid) TO authenticated;

DROP POLICY IF EXISTS live_sessions_select ON public.live_sessions;
DROP POLICY IF EXISTS live_participants_rw ON public.live_participants;
-- live_sessions_host was ALL (host could INSERT a session on ANY quiz_id and use submit_live_answer as a
-- grading oracle, or edit status/index directly). Sessions are created/advanced by RPC only; host may delete.
DROP POLICY IF EXISTS live_sessions_host ON public.live_sessions;
CREATE POLICY live_sessions_host ON public.live_sessions FOR DELETE USING (auth.uid() = host_user_id);
CREATE POLICY live_sessions_select ON public.live_sessions
  FOR SELECT USING (public.is_live_member(id));
CREATE POLICY live_participants_select ON public.live_participants
  FOR SELECT USING (public.is_live_member(live_session_id));

CREATE FUNCTION public.create_live_session(p_quiz_id uuid, p_time_limit_s int DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_subject_id uuid;
  v_id uuid;
  v_pin text;
BEGIN
  SELECT subject_id INTO v_subject_id FROM public.quizzes WHERE id = p_quiz_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  FOR i IN 1..10 LOOP
    v_pin := (100000 + floor(random() * 900000))::int::text;
    BEGIN
      INSERT INTO public.live_sessions (quiz_id, host_user_id, pin_code, config_json)
      VALUES (p_quiz_id, auth.uid(), v_pin,
              jsonb_build_object('time_limit_s', LEAST(120, GREATEST(5, COALESCE(p_time_limit_s, 20)))))
      RETURNING id INTO v_id;
      RETURN jsonb_build_object('id', v_id, 'pin', v_pin);
    EXCEPTION WHEN unique_violation THEN
      NULL; -- pin collision, retry
    END;
  END LOOP;
  RAISE EXCEPTION 'could not allocate pin';
END;
$$;

CREATE FUNCTION public.join_live_session(p_pin text, p_nickname text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_session_id uuid;
  v_nick text := trim(COALESCE(p_nickname, ''));
  v_pid uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  IF char_length(v_nick) NOT BETWEEN 1 AND 24 THEN
    RAISE EXCEPTION 'invalid nickname';
  END IF;

  SELECT id INTO v_session_id FROM public.live_sessions
  WHERE pin_code = p_pin AND status IN ('lobby', 'active');
  IF v_session_id IS NULL THEN
    RAISE EXCEPTION 'session not found';
  END IF;

  INSERT INTO public.live_participants (live_session_id, user_id, nickname)
  VALUES (v_session_id, v_uid, v_nick)
  ON CONFLICT (live_session_id, user_id) DO NOTHING
  RETURNING id INTO v_pid;

  IF v_pid IS NULL THEN
    SELECT id INTO v_pid FROM public.live_participants
    WHERE live_session_id = v_session_id AND user_id = v_uid;
  END IF;

  RETURN jsonb_build_object('live_session_id', v_session_id, 'participant_id', v_pid);
END;
$$;

CREATE FUNCTION public.advance_live_session(p_live_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.live_sessions%ROWTYPE;
  v_total int;
BEGIN
  SELECT * INTO v_s FROM public.live_sessions WHERE id = p_live_session_id FOR UPDATE;
  IF NOT FOUND OR v_s.host_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_s.status = 'finished' THEN
    RAISE EXCEPTION 'session finished';
  END IF;

  SELECT count(*) INTO v_total FROM public.quiz_question_order(v_s.quiz_id);

  IF v_s.status = 'lobby' THEN
    v_s.status := 'active';
    v_s.current_question_index := 0;
  ELSE
    v_s.current_question_index := v_s.current_question_index + 1;
  END IF;

  IF v_s.current_question_index >= v_total THEN
    v_s.status := 'finished';
    v_s.ended_at := now();
  ELSE
    v_s.question_started_at := now();
  END IF;

  UPDATE public.live_sessions
  SET status = v_s.status, current_question_index = v_s.current_question_index,
      question_started_at = v_s.question_started_at, ended_at = v_s.ended_at
  WHERE id = p_live_session_id;

  RETURN jsonb_build_object('status', v_s.status, 'current_question_index', v_s.current_question_index,
                            'question_started_at', v_s.question_started_at, 'total', v_total);
END;
$$;

-- Current live question (no keys) for participants, who may hold no subject role.
CREATE FUNCTION public.get_live_question(p_live_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.live_sessions%ROWTYPE;
  v_result jsonb;
BEGIN
  SELECT * INTO v_s FROM public.live_sessions WHERE id = p_live_session_id;
  IF NOT FOUND OR NOT public.is_live_member(p_live_session_id) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF v_s.status <> 'active' THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'position', o."position", 'question_id', qu.id,
    'variant', jsonb_build_object('id', v.id, 'variant_type', v.variant_type,
                                  'question_text', v.question_text, 'choices', v.choices),
    'question_started_at', v_s.question_started_at,
    'time_limit_s', (v_s.config_json ->> 'time_limit_s')::int)
  INTO v_result
  FROM public.quiz_question_order(v_s.quiz_id) o
  JOIN public.questions qu ON qu.id = o.question_id
  JOIN public.question_variants v ON v.id = public.default_variant_id(qu.id)
  WHERE o."position" = v_s.current_question_index;
  RETURN v_result;
END;
$$;

CREATE FUNCTION public.submit_live_answer(p_live_session_id uuid, p_selected_index int)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_s public.live_sessions%ROWTYPE;
  v_p public.live_participants%ROWTYPE;
  v_question_id uuid;
  v_tier smallint;
  v_var public.question_variants%ROWTYPE;
  v_key_index int;
  v_session_id uuid;
  v_limit numeric;
  v_elapsed numeric;
  v_is_correct boolean;
  v_streak int;
  v_points int := 0;
  v_total_score int;
BEGIN
  -- Row lock serializes concurrent submits from the same participant ("already answered" is race-free)
  SELECT * INTO v_p FROM public.live_participants
  WHERE live_session_id = p_live_session_id AND user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden: not a participant';
  END IF;

  SELECT * INTO v_s FROM public.live_sessions WHERE id = p_live_session_id;
  IF v_s.status <> 'active' OR v_s.question_started_at IS NULL THEN
    RAISE EXCEPTION 'session not active';
  END IF;

  SELECT o.question_id INTO v_question_id
  FROM public.quiz_question_order(v_s.quiz_id) o WHERE o."position" = v_s.current_question_index;
  IF v_question_id IS NULL THEN
    RAISE EXCEPTION 'no current question';
  END IF;

  v_limit := (v_s.config_json ->> 'time_limit_s')::numeric;
  v_elapsed := EXTRACT(EPOCH FROM now() - v_s.question_started_at);
  IF v_elapsed > v_limit THEN
    RAISE EXCEPTION 'time up';
  END IF;

  SELECT id INTO v_session_id FROM public.quiz_sessions
  WHERE user_id = v_uid AND live_session_id = p_live_session_id;
  IF v_session_id IS NULL THEN
    INSERT INTO public.quiz_sessions (user_id, quiz_id, live_session_id, mode)
    VALUES (v_uid, v_s.quiz_id, p_live_session_id, 'kahoot_live')
    RETURNING id INTO v_session_id;
  END IF;

  IF EXISTS (SELECT 1 FROM public.question_attempts WHERE session_id = v_session_id AND question_id = v_question_id) THEN
    RAISE EXCEPTION 'already answered';
  END IF;

  SELECT * INTO v_var FROM public.question_variants WHERE id = public.default_variant_id(v_question_id);
  SELECT tier INTO v_tier FROM public.questions WHERE id = v_question_id;
  SELECT correct_answer_index INTO v_key_index FROM quiz_secrets.variant_answer_keys WHERE variant_id = v_var.id;

  v_is_correct := v_var.variant_type IN ('mcq', 'true_false', 'situational')
                  AND p_selected_index IS NOT NULL AND p_selected_index = v_key_index;
  v_streak := CASE WHEN v_is_correct THEN v_p.current_streak + 1 ELSE 0 END;
  IF v_is_correct THEN
    v_points := round(500 + 500 * (1 - v_elapsed / v_limit))::int + 100 * LEAST(v_streak - 1, 5);
  END IF;

  -- Intentionally NO user_question_mastery update: grade_attempt stays the single mastery writer.
  INSERT INTO public.question_attempts (
    session_id, user_id, question_id, variant_id, mode, tier, submitted_payload, is_correct, is_skipped, time_ms
  ) VALUES (
    v_session_id, v_uid, v_question_id, v_var.id, 'kahoot_live', v_tier,
    jsonb_build_object('selected_index', p_selected_index), v_is_correct, false, (v_elapsed * 1000)::int
  );

  UPDATE public.live_participants
  SET score = score + v_points, current_streak = v_streak
  WHERE id = v_p.id
  RETURNING score INTO v_total_score;

  RETURN jsonb_build_object('is_correct', v_is_correct, 'points', v_points, 'score', v_total_score, 'streak', v_streak);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_live_session(uuid, int) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.join_live_session(text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.advance_live_session(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_live_question(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.submit_live_answer(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_live_session(uuid, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_live_session(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.advance_live_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_question(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_live_answer(uuid, int) TO authenticated;

-- ===== E. formatVersion 2 import (SECURITY INVOKER: RLS applies; one transaction) =====
CREATE FUNCTION public.import_quiz(p_subject_id uuid, p_payload jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_quiz_id uuid;
  v_sections jsonb := '{}'::jsonb;  -- ref -> section id
  v_sec jsonb;
  v_q jsonb;
  v_v jsonb;
  v_qid uuid;
  v_vid uuid;
  v_ref text;
  v_sid uuid;
  v_type text;
  v_has_default boolean;
  i int := 0;
  j int;
BEGIN
  IF NOT public.has_subject_role(p_subject_id, ARRAY['owner','editor']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_payload ->> 'formatVersion' IS DISTINCT FROM '2' THEN
    RAISE EXCEPTION 'unsupported formatVersion';
  END IF;
  IF jsonb_array_length(COALESCE(p_payload -> 'questions', '[]')) > 500 THEN
    RAISE EXCEPTION 'too many questions (max 500)';
  END IF;

  INSERT INTO public.quizzes (subject_id, owner_id, title, description)
  VALUES (p_subject_id, auth.uid(), p_payload ->> 'title', p_payload ->> 'description')
  RETURNING id INTO v_quiz_id;

  FOR v_sec IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload -> 'sections', '[]')) LOOP
    INSERT INTO public.quiz_sections (quiz_id, title, description, sort_order)
    VALUES (v_quiz_id, v_sec ->> 'title', v_sec ->> 'description', i)
    RETURNING id INTO v_sid;
    v_sections := v_sections || jsonb_build_object(v_sec ->> 'ref', v_sid);
    i := i + 1;
  END LOOP;

  i := 0;
  FOR v_q IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload -> 'questions', '[]')) LOOP
    v_ref := v_q ->> 'sectionRef';
    v_sid := NULL;
    IF v_ref IS NOT NULL THEN
      IF NOT v_sections ? v_ref THEN
        RAISE EXCEPTION 'unknown sectionRef: %', v_ref;
      END IF;
      v_sid := (v_sections ->> v_ref)::uuid;
    END IF;
    IF jsonb_array_length(COALESCE(v_q -> 'variants', '[]')) NOT BETWEEN 1 AND 10 THEN
      RAISE EXCEPTION 'each question needs 1..10 variants';
    END IF;

    INSERT INTO public.questions (
      quiz_id, section_id, sort_order, tier, source_page,
      target_term, source_snippet, question_snippet, answer_snippet
    ) VALUES (
      v_quiz_id, v_sid, i,
      COALESCE((v_q ->> 'tier')::smallint, 1), COALESCE((v_q ->> 'sourcePage')::int, 1),
      COALESCE(v_q ->> 'targetTerm', ''), COALESCE(v_q ->> 'sourceSnippet', ''),
      COALESCE(v_q ->> 'questionSnippet', ''), COALESCE(v_q ->> 'answerSnippet', '')
    ) RETURNING id INTO v_qid;

    v_has_default := EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_q -> 'variants') x WHERE (x ->> 'isDefault')::boolean IS TRUE);
    j := 0;
    FOR v_v IN SELECT * FROM jsonb_array_elements(v_q -> 'variants') LOOP
      v_type := v_v ->> 'type';
      IF v_type IS NULL OR v_type NOT IN ('mcq', 'true_false', 'checkbox', 'sentence', 'situational') THEN
        RAISE EXCEPTION 'invalid variant type: %', v_type;
      END IF;

      INSERT INTO public.question_variants (question_id, variant_type, stem_style, question_text, choices, is_default, sort_order)
      VALUES (
        v_qid, v_type, COALESCE(v_v ->> 'stemStyle', 'blank'), COALESCE(v_v ->> 'text', ''),
        COALESCE(v_v -> 'choices', '[]'::jsonb),
        CASE WHEN v_has_default THEN COALESCE((v_v ->> 'isDefault')::boolean, false) ELSE j = 0 END,
        j
      ) RETURNING id INTO v_vid;

      PERFORM public.upsert_variant_answer_key(
        v_vid,
        (v_v #>> '{answer,index}')::int,
        ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_v #> '{answer,indices}', '[]'::jsonb))::int),
        ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_v #> '{answer,texts}', '[]'::jsonb))),
        NULL
      );
      j := j + 1;
    END LOOP;
    i := i + 1;
  END LOOP;

  RETURN v_quiz_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.import_quiz(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_quiz(uuid, jsonb) TO authenticated;
