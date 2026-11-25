-- Removes the sample subject seeded by migrations/0019_sample_subject.sql. Run once in the SQL editor
-- (not a migration; it is never pushed). Safe to re-run.

-- 1. Stop auto-joining new users (handle_new_user as it was before 0019).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- 2. Delete the subject. Topics, quizzes, sections, questions, variants (+ answer keys), members, sessions,
--    attempts, mastery, reviewers and schedule items all cascade from it.
DELETE FROM public.subjects WHERE id = '00000000-0000-4000-a000-00000000c55a';

-- 3. Delete the placeholder owner (profile cascades).
DELETE FROM auth.users WHERE id = '00000000-0000-4000-a000-00000000c55b';

-- 4. Restore the pre-0019 member visibility (the sample-subject exclusions are harmless once it is gone).
CREATE OR REPLACE FUNCTION public.list_subject_members(p_subject_id uuid)
RETURNS TABLE (user_id uuid, email text, display_name text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT sm.user_id, u.email::text, p.display_name, sm.role
  FROM public.subject_members sm
  JOIN auth.users u ON u.id = sm.user_id
  LEFT JOIN public.profiles p ON p.id = sm.user_id
  WHERE sm.subject_id = p_subject_id
    AND public.has_subject_role(p_subject_id, ARRAY['owner','editor','viewer'])
  ORDER BY sm.created_at;
$$;
DROP POLICY IF EXISTS subject_members_select ON public.subject_members;
CREATE POLICY subject_members_select ON public.subject_members
  FOR SELECT USING (public.has_subject_role(subject_id, ARRAY['owner','editor','viewer']));
DROP POLICY IF EXISTS profiles_select_comember ON public.profiles;
CREATE POLICY profiles_select_comember ON public.profiles FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.subject_members me
    JOIN public.subject_members them ON them.subject_id = me.subject_id
    WHERE me.user_id = auth.uid() AND them.user_id = profiles.id
  )
);
