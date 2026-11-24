-- M3 maker RPCs: editor-only answer key read + atomic quiz reorder.

CREATE OR REPLACE FUNCTION public.get_quiz_answer_keys(p_quiz_id uuid)
RETURNS TABLE (
  variant_id uuid,
  correct_answer_index int,
  correct_answer_indices int[],
  expected_text_answers text[],
  grading_rubric text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, quiz_secrets
AS $$
#variable_conflict use_column
DECLARE
  v_subject_id uuid;
BEGIN
  SELECT q.subject_id INTO v_subject_id FROM public.quizzes q WHERE q.id = p_quiz_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  RETURN QUERY
  SELECT k.variant_id, k.correct_answer_index, k.correct_answer_indices,
         k.expected_text_answers, k.grading_rubric
  FROM public.questions qu
  JOIN public.question_variants v ON v.question_id = qu.id
  JOIN quiz_secrets.variant_answer_keys k ON k.variant_id = v.id
  WHERE qu.quiz_id = p_quiz_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reorder_quiz(p_quiz_id uuid, p_sections jsonb, p_questions jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_questions) AS r(id uuid, section_id uuid, sort_order int)
    WHERE r.section_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.quiz_sections s
        WHERE s.id = r.section_id AND s.quiz_id = p_quiz_id
      )
  ) THEN
    RAISE EXCEPTION 'section does not belong to quiz';
  END IF;

  UPDATE public.quiz_sections s
  SET sort_order = r.sort_order
  FROM jsonb_to_recordset(p_sections) AS r(id uuid, sort_order int)
  WHERE s.id = r.id AND s.quiz_id = p_quiz_id;

  UPDATE public.questions q
  SET section_id = r.section_id, sort_order = r.sort_order, updated_at = now()
  FROM jsonb_to_recordset(p_questions) AS r(id uuid, section_id uuid, sort_order int)
  WHERE q.id = r.id AND q.quiz_id = p_quiz_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_quiz_answer_keys(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_quiz_answer_keys(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.reorder_quiz(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_quiz(uuid, jsonb, jsonb) TO authenticated;
