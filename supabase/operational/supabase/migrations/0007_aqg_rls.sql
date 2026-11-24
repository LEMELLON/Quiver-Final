-- 0007: policies for AQG tables (RLS enabled in 0004 with no policies).
-- Note: concept_senses_rw (0004) is FOR ALL with USING only; Postgres reuses USING as
-- WITH CHECK when WITH CHECK is omitted, so INSERT/UPDATE already work. No change needed.

CREATE POLICY aqg_runs_own_insert ON public.aqg_runs FOR INSERT WITH CHECK (
  user_id = auth.uid()
  AND (quiz_id IS NULL OR EXISTS (
    SELECT 1 FROM public.quizzes q
    WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  ))
);
CREATE POLICY aqg_runs_own_select ON public.aqg_runs FOR SELECT USING (
  user_id = auth.uid()
  AND (quiz_id IS NULL OR EXISTS (
    SELECT 1 FROM public.quizzes q
    WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  ))
);
CREATE POLICY aqg_runs_own_update ON public.aqg_runs FOR UPDATE USING (
  user_id = auth.uid()
  AND (quiz_id IS NULL OR EXISTS (
    SELECT 1 FROM public.quizzes q
    WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  ))
) WITH CHECK (
  user_id = auth.uid()
  AND (quiz_id IS NULL OR EXISTS (
    SELECT 1 FROM public.quizzes q
    WHERE q.id = quiz_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  ))
);

CREATE POLICY nlp_vars_rw ON public.question_nlp_variables
  FOR ALL USING (EXISTS (
    SELECT 1 FROM public.questions qu JOIN public.quizzes q ON q.id = qu.quiz_id
    WHERE qu.id = question_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  )) WITH CHECK (EXISTS (
    SELECT 1 FROM public.questions qu JOIN public.quizzes q ON q.id = qu.quiz_id
    WHERE qu.id = question_id AND public.has_subject_role(q.subject_id, ARRAY['owner','editor'])
  ));
CREATE POLICY nlp_vars_ro ON public.question_nlp_variables
  FOR SELECT USING (EXISTS (
    SELECT 1 FROM public.questions qu JOIN public.quizzes q ON q.id = qu.quiz_id
    WHERE qu.id = question_id AND public.has_subject_role(q.subject_id, ARRAY['viewer'])
  ));
