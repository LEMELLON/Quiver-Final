-- Atomic maker save: question + default variant + answer key in one transaction.
-- SECURITY INVOKER so questions_rw / variants_rw RLS apply; any exception rolls everything back.
-- Keys absent from p_question / p_variant keep their current value; a present JSON null clears nullable columns.
CREATE OR REPLACE FUNCTION public.save_question(
  p_question_id uuid,
  p_question jsonb,
  p_variant_id uuid,
  p_variant jsonb,
  p_correct_answer_index int DEFAULT NULL,
  p_correct_answer_indices int[] DEFAULT NULL,
  p_expected_text_answers text[] DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE public.questions SET
    section_id = CASE WHEN p_question ? 'section_id' THEN (p_question->>'section_id')::uuid ELSE section_id END,
    source_page = CASE WHEN p_question ? 'source_page' THEN (p_question->>'source_page')::int ELSE source_page END,
    target_term = CASE WHEN p_question ? 'target_term' THEN p_question->>'target_term' ELSE target_term END,
    source_snippet = CASE WHEN p_question ? 'source_snippet' THEN p_question->>'source_snippet' ELSE source_snippet END,
    question_snippet = CASE WHEN p_question ? 'question_snippet' THEN p_question->>'question_snippet' ELSE question_snippet END,
    answer_snippet = CASE WHEN p_question ? 'answer_snippet' THEN p_question->>'answer_snippet' ELSE answer_snippet END,
    tier = CASE WHEN p_question ? 'tier' THEN (p_question->>'tier')::smallint ELSE tier END,
    verification_status = CASE WHEN p_question ? 'verification_status' THEN p_question->>'verification_status' ELSE verification_status END,
    updated_at = now(),
    revision = revision + 1
  WHERE id = p_question_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'question not found or forbidden';
  END IF;

  UPDATE public.question_variants SET
    variant_type = CASE WHEN p_variant ? 'variant_type' THEN p_variant->>'variant_type' ELSE variant_type END,
    stem_style = CASE WHEN p_variant ? 'stem_style' THEN p_variant->>'stem_style' ELSE stem_style END,
    question_text = CASE WHEN p_variant ? 'question_text' THEN p_variant->>'question_text' ELSE question_text END,
    choices = CASE WHEN p_variant ? 'choices' THEN p_variant->'choices' ELSE choices END,
    updated_at = now()
  WHERE id = p_variant_id AND question_id = p_question_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'variant not found or forbidden';
  END IF;

  PERFORM public.upsert_variant_answer_key(
    p_variant_id, p_correct_answer_index, p_correct_answer_indices, p_expected_text_answers, NULL
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_question(uuid, jsonb, uuid, jsonb, int, int[], text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_question(uuid, jsonb, uuid, jsonb, int, int[], text[]) TO authenticated;
