-- Reviewer RLS hardening: access follows current subject role only (no owner_id bypass)
DROP POLICY IF EXISTS reviewers_rw ON public.reviewers;
DROP POLICY IF EXISTS reviewer_elements_rw ON public.reviewer_elements;

CREATE POLICY reviewers_ins ON public.reviewers
  FOR INSERT WITH CHECK (
    owner_id = auth.uid() AND public.has_subject_role(subject_id, ARRAY['owner','editor'])
  );
CREATE POLICY reviewers_sel ON public.reviewers
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY reviewers_upd ON public.reviewers
  FOR UPDATE USING (public.has_subject_role(subject_id, ARRAY['owner','editor']))
  WITH CHECK (public.has_subject_role(subject_id, ARRAY['owner','editor']));
CREATE POLICY reviewers_del ON public.reviewers
  FOR DELETE USING (public.has_subject_role(subject_id, ARRAY['owner','editor']));

CREATE POLICY reviewer_elements_rw ON public.reviewer_elements
  FOR ALL
  USING (EXISTS (SELECT 1 FROM public.reviewers r WHERE r.id = reviewer_id
    AND public.has_subject_role(r.subject_id, ARRAY['owner','editor'])))
  WITH CHECK (EXISTS (SELECT 1 FROM public.reviewers r WHERE r.id = reviewer_id
    AND public.has_subject_role(r.subject_id, ARRAY['owner','editor'])));

CREATE OR REPLACE FUNCTION public.forbid_reviewer_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'reviewers.owner_id is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER reviewers_owner_id_immutable
  BEFORE UPDATE ON public.reviewers
  FOR EACH ROW EXECUTE FUNCTION public.forbid_reviewer_owner_change();
