-- Attempt integrity: clients can no longer forge attempts, mastery or session scores.
-- Writers are SECURITY DEFINER only (grade_attempt, submit_live_answer, finish_session, start_quiz_session,
-- set_question_retired). Definer functions run as the table owner, so these policies do not affect them.

-- ===== question_attempts: read-own only =====
DROP POLICY IF EXISTS question_attempts_own ON public.question_attempts;
CREATE POLICY question_attempts_select ON public.question_attempts FOR SELECT USING (auth.uid() = user_id);

-- ===== user_question_mastery: read-own only =====
DROP POLICY IF EXISTS mastery_own ON public.user_question_mastery;
CREATE POLICY mastery_select ON public.user_question_mastery FOR SELECT USING (auth.uid() = user_id);

-- ===== quiz_sessions: read-own only =====
DROP POLICY IF EXISTS quiz_sessions_own ON public.quiz_sessions;
CREATE POLICY quiz_sessions_select ON public.quiz_sessions FOR SELECT USING (auth.uid() = user_id);

-- Defense in depth: no DML privileges at all for client roles (RLS would already deny without a policy)
REVOKE INSERT, UPDATE, DELETE ON public.question_attempts, public.user_question_mastery, public.quiz_sessions
  FROM PUBLIC, anon, authenticated;

-- ===== RPC: retire / un-retire a question for the caller =====
CREATE FUNCTION public.set_question_retired(p_question_id uuid, p_retired boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  IF p_retired IS NULL THEN
    RAISE EXCEPTION 'invalid retired flag';
  END IF;

  SELECT qz.subject_id INTO v_subject_id
  FROM public.questions qu JOIN public.quizzes qz ON qz.id = qu.quiz_id
  WHERE qu.id = p_question_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  INSERT INTO public.user_question_mastery (user_id, question_id, retired_by_user)
  VALUES (v_uid, p_question_id, p_retired)
  ON CONFLICT (user_id, question_id) DO UPDATE SET retired_by_user = EXCLUDED.retired_by_user;
END;
$$;

-- ===== RPC: start a (non-live) quiz session =====
CREATE FUNCTION public.start_quiz_session(p_quiz_id uuid, p_mode text, p_exam_level smallint DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject_id uuid;
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  -- kahoot_live sessions are created only by submit_live_answer
  IF p_mode IS NULL OR p_mode NOT IN ('normal', 'tiered', 'kahoot_solo', 'flashcard', 'qr_exam') THEN
    RAISE EXCEPTION 'invalid mode';
  END IF;
  IF p_mode = 'tiered' THEN
    IF p_exam_level IS NULL OR p_exam_level NOT BETWEEN 1 AND 4 THEN
      RAISE EXCEPTION 'invalid exam level';
    END IF;
  ELSIF p_exam_level IS NOT NULL THEN
    RAISE EXCEPTION 'exam level only applies to tiered mode';
  END IF;

  SELECT subject_id INTO v_subject_id FROM public.quizzes WHERE id = p_quiz_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  INSERT INTO public.quiz_sessions (user_id, quiz_id, mode, exam_level)
  VALUES (v_uid, p_quiz_id, p_mode, p_exam_level)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_question_retired(uuid, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.start_quiz_session(uuid, text, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_question_retired(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_quiz_session(uuid, text, smallint) TO authenticated;
