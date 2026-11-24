-- M1: Member sharing by email, co-member profile visibility, and private `sources` storage bucket

-- Co-members can see each other's display names (needed for the sharing UI)
CREATE POLICY profiles_select_comember ON public.profiles FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.subject_members me
    JOIN public.subject_members them ON them.subject_id = me.subject_id
    WHERE me.user_id = auth.uid() AND them.user_id = profiles.id
  )
);

-- Members list with emails (auth.users is not exposed to clients)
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

-- Owner invites an existing user by email (or changes their role)
CREATE OR REPLACE FUNCTION public.upsert_subject_member(p_subject_id uuid, p_email text, p_role text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  IF NOT public.has_subject_role(p_subject_id, ARRAY['owner']) THEN
    RAISE EXCEPTION 'forbidden: owner role required';
  END IF;
  IF p_role NOT IN ('owner', 'editor', 'viewer') THEN
    RAISE EXCEPTION 'invalid role';
  END IF;
  SELECT id INTO v_user FROM auth.users WHERE lower(email) = lower(trim(p_email));
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'no user with that email has signed up yet';
  END IF;
  INSERT INTO public.subject_members (subject_id, user_id, role)
  VALUES (p_subject_id, v_user, p_role)
  ON CONFLICT (subject_id, user_id) DO UPDATE SET role = EXCLUDED.role;
  RETURN v_user;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.list_subject_members(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.upsert_subject_member(uuid, text, text) FROM anon;

-- Private bucket; object path = <subject_id>/<source_id>/<filename>
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('sources', 'sources', false, 52428800)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY sources_objects_read ON storage.objects FOR SELECT USING (
  bucket_id = 'sources'
  AND public.has_subject_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','editor','viewer'])
);
CREATE POLICY sources_objects_write ON storage.objects FOR INSERT WITH CHECK (
  bucket_id = 'sources'
  AND public.has_subject_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','editor'])
);
CREATE POLICY sources_objects_delete ON storage.objects FOR DELETE USING (
  bucket_id = 'sources'
  AND public.has_subject_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','editor'])
);
