-- Printed exams must detect later variant edits/deletes. One helper builds items + hash for create and get.
CREATE OR REPLACE FUNCTION public.exam_items_hash(p_quiz_id uuid, p_question_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, extensions
AS $$
  WITH items AS (
    -- Inner join drops questions that are foreign to the quiz or have no variant.
    SELECT jsonb_agg(jsonb_build_object(
             'position', i.ord, 'question_id', i.qid, 'variant_id', v.id, 'variant_type', v.variant_type,
             'question_text', v.question_text, 'choices', v.choices) ORDER BY i.ord) AS j
    FROM unnest(p_question_ids) WITH ORDINALITY AS i(qid, ord)
    JOIN public.questions qu ON qu.id = i.qid AND qu.quiz_id = p_quiz_id
    JOIN public.question_variants v ON v.id = public.default_variant_id(qu.id))
  SELECT jsonb_build_object('items', j,
           'hash', encode(digest(convert_to(j::text, 'UTF8'), 'sha256'), 'hex'))
  FROM items;
$$;
REVOKE EXECUTE ON FUNCTION public.exam_items_hash(uuid, uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_printable_exam(p_reviewer_id uuid, p_quiz_id uuid, p_question_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_subject_id uuid;
  v_quiz_subject uuid;
  v_n int := COALESCE(array_length(p_question_ids, 1), 0);
  v_calc jsonb;
  v_items jsonb;
  v_hash text;
  v_id uuid := gen_random_uuid();
  v_qr jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  IF v_n NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'select 1 to 100 questions';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_question_ids) x) <> v_n THEN
    RAISE EXCEPTION 'duplicate questions';
  END IF;

  SELECT subject_id INTO v_subject_id FROM public.reviewers WHERE id = p_reviewer_id;
  IF v_subject_id IS NULL OR NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  SELECT subject_id INTO v_quiz_subject FROM public.quizzes WHERE id = p_quiz_id;
  IF v_quiz_subject IS DISTINCT FROM v_subject_id THEN
    RAISE EXCEPTION 'quiz is not in the reviewer subject';
  END IF;

  v_calc := public.exam_items_hash(p_quiz_id, p_question_ids);
  v_items := v_calc->'items';
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_items) <> v_n THEN
    RAISE EXCEPTION 'invalid questions';
  END IF;
  v_hash := v_calc->>'hash';
  v_qr := jsonb_build_object('e', v_id, 'h', left(v_hash, 16));

  INSERT INTO public.printable_exams (id, reviewer_id, version_hash, qr_payload, answer_sheet_layout)
  VALUES (v_id, p_reviewer_id, v_hash, v_qr, jsonb_build_object('items',
    (SELECT jsonb_agg(jsonb_build_object(
        'position', e->'position', 'question_id', e->'question_id', 'variant_id', e->'variant_id',
        'variant_type', e->'variant_type',
        'choice_count', CASE WHEN jsonb_typeof(e->'choices') = 'array' THEN jsonb_array_length(e->'choices') ELSE 0 END)
        ORDER BY ord)
     FROM jsonb_array_elements(v_items) WITH ORDINALITY AS t(e, ord))));

  RETURN jsonb_build_object('id', v_id, 'version_hash', v_hash, 'qr_payload', v_qr);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_printable_exam(p_exam_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_exam public.printable_exams%ROWTYPE;
  v_subject_id uuid;
  v_title text;
  v_quiz_id uuid;
  v_items jsonb;
  v_calc jsonb;
  v_n int;
  v_stale boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;
  SELECT * INTO v_exam FROM public.printable_exams WHERE id = p_exam_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found';
  END IF;
  SELECT subject_id, title INTO v_subject_id, v_title FROM public.reviewers WHERE id = v_exam.reviewer_id;
  IF NOT public.has_subject_role(v_subject_id, ARRAY['owner','editor','viewer']) THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  SELECT qu.quiz_id INTO v_quiz_id
  FROM public.questions qu
  WHERE qu.id = (v_exam.answer_sheet_layout->'items'->0->>'question_id')::uuid;

  SELECT jsonb_agg(jsonb_build_object(
           'position', (it->>'position')::int,
           'question_id', it->>'question_id',
           'variant', jsonb_build_object('id', v.id, 'variant_type', v.variant_type,
                                         'question_text', v.question_text, 'choices', v.choices))
         ORDER BY (it->>'position')::int)
  INTO v_items
  FROM jsonb_array_elements(v_exam.answer_sheet_layout->'items') AS it
  JOIN public.question_variants v ON v.id = (it->>'variant_id')::uuid;

  -- Stale: recomputed hash differs, or any layout question/variant is gone (item count differs).
  v_n := jsonb_array_length(v_exam.answer_sheet_layout->'items');
  v_calc := public.exam_items_hash(v_quiz_id, ARRAY(
    SELECT (it->>'question_id')::uuid
    FROM jsonb_array_elements(v_exam.answer_sheet_layout->'items') AS it
    ORDER BY (it->>'position')::int));
  v_stale := v_quiz_id IS NULL
    OR jsonb_typeof(v_calc->'items') IS DISTINCT FROM 'array'
    OR jsonb_array_length(v_calc->'items') <> v_n
    OR (v_calc->>'hash') IS DISTINCT FROM v_exam.version_hash;

  RETURN jsonb_build_object('exam_id', v_exam.id, 'quiz_id', v_quiz_id, 'version_hash', v_exam.version_hash,
                            'title', v_title, 'items', COALESCE(v_items, '[]'::jsonb), 'stale', v_stale);
END;
$$;
