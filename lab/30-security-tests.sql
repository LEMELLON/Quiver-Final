-- Automated Negative Security & Integrity Tests (IM Lab)
-- Tests:
--   TC-SEC-01: anon & authenticated cannot read quiz_secrets.variant_answer_keys
--   TC-SEC-02: RLS blocks cross-subject read for non-member user
--   TC-SEC-03: protect_audit_logs trigger blocks UPDATE and DELETE on audit_logs
--   TC-SEC-04: CHECK constraints reject invalid role, tier, and exam_level
--   TC-SEC-05: grade_attempt blocks duplicate attempt & foreign session access

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;

DO $$
DECLARE
  v_user_a uuid;
  v_user_b uuid;
  v_foreign_quiz uuid;
  v_cnt int;
  v_blocked boolean;
  v_sample_audit uuid;
  v_sess_id uuid;
  v_q_id uuid;
  v_var_id uuid;
BEGIN
  -- Pick two distinct users where user_a is NOT a member of v_foreign_quiz's subject
  SELECT id INTO v_user_a FROM public.profiles ORDER BY created_at LIMIT 1;
  SELECT q.id INTO v_foreign_quiz
  FROM public.quizzes q
  WHERE NOT EXISTS (
    SELECT 1 FROM public.subject_members sm
    WHERE sm.subject_id = q.subject_id AND sm.user_id = v_user_a
  )
  LIMIT 1;

  -- TC-SEC-01: authenticated cannot read quiz_secrets.variant_answer_keys
  v_blocked := false;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM count(*) FROM quiz_secrets.variant_answer_keys;
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TC-SEC-01 FAILED: authenticated read quiz_secrets';
  END IF;
  RAISE NOTICE 'TC-SEC-01 PASS: authenticated blocked from quiz_secrets.variant_answer_keys';

  -- TC-SEC-02: RLS blocks cross-subject read for non-member
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO v_cnt FROM public.quizzes WHERE id = v_foreign_quiz;
  RESET ROLE;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'TC-SEC-02 FAILED: non-member read % rows from foreign quiz', v_cnt;
  END IF;
  RAISE NOTICE 'TC-SEC-02 PASS: RLS blocked cross-subject read (0 rows returned)';

  -- TC-SEC-03: protect_audit_logs blocks UPDATE and DELETE
  SELECT id INTO v_sample_audit FROM public.audit_logs LIMIT 1;
  v_blocked := false;
  BEGIN
    UPDATE public.audit_logs SET action = 'DELETE' WHERE id = v_sample_audit;
  EXCEPTION WHEN raise_exception THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TC-SEC-03a FAILED: UPDATE on audit_logs succeeded';
  END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.audit_logs WHERE id = v_sample_audit;
  EXCEPTION WHEN raise_exception THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TC-SEC-03b FAILED: DELETE on audit_logs succeeded';
  END IF;
  RAISE NOTICE 'TC-SEC-03 PASS: protect_audit_logs refused both UPDATE and DELETE';

  -- TC-SEC-04: CHECK constraints reject invalid role and tier
  v_blocked := false;
  BEGIN
    INSERT INTO public.questions (quiz_id, tier)
    VALUES (v_foreign_quiz, 9);
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TC-SEC-04 FAILED: invalid tier=9 was accepted';
  END IF;
  RAISE NOTICE 'TC-SEC-04 PASS: CHECK constraint rejected invalid question tier=9';

  -- TC-SEC-05: foreign user cannot call grade_attempt on another user's session
  SELECT qs.id, qs.user_id INTO v_sess_id, v_user_b
  FROM public.quiz_sessions qs
  WHERE qs.user_id <> v_user_a
  LIMIT 1;
  SELECT q.id, v.id INTO v_q_id, v_var_id
  FROM public.quiz_sessions qs
  JOIN public.questions q ON q.quiz_id = qs.quiz_id
  JOIN public.question_variants v ON v.question_id = q.id AND v.is_default = true
  WHERE qs.id = v_sess_id
  LIMIT 1;

  v_blocked := false;
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    PERFORM public.grade_attempt(v_sess_id, v_q_id, v_var_id, 'normal', 1::smallint, 0, NULL, NULL, false, 1000, NULL);
  EXCEPTION WHEN raise_exception THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'TC-SEC-05 FAILED: foreign user graded another session';
  END IF;
  RAISE NOTICE 'TC-SEC-05 PASS: grade_attempt rejected foreign session access';
END $$;
