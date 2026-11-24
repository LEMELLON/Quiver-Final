-- M1 hardening: last-owner guard, subjects.owner_id immutability, storage cast safety, RPC grants

-- Block demoting/removing a subject's last owner; skipped when the subject or profile is already gone
-- (FK cascades run after the parent row is deleted, so the parent no longer exists in this check).
CREATE OR REPLACE FUNCTION public.guard_last_subject_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.role = 'owner'
     AND (TG_OP = 'DELETE' OR NEW.role <> 'owner')
     AND EXISTS (SELECT 1 FROM public.subjects WHERE id = OLD.subject_id)
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = OLD.user_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.subject_members
       WHERE subject_id = OLD.subject_id AND role = 'owner' AND user_id <> OLD.user_id
     )
  THEN
    RAISE EXCEPTION 'subject must keep at least one owner';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER subject_members_last_owner_guard
  BEFORE UPDATE OR DELETE ON public.subject_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_subject_owner();

-- owner_id is the creator; ownership changes go through subject_members
CREATE OR REPLACE FUNCTION public.forbid_subject_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'subjects.owner_id is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER subjects_owner_id_immutable
  BEFORE UPDATE ON public.subjects
  FOR EACH ROW EXECUTE FUNCTION public.forbid_subject_owner_change();

-- Evaluate the ::uuid cast only for the sources bucket and only for uuid-shaped first segments
DROP POLICY IF EXISTS sources_objects_read ON storage.objects;
DROP POLICY IF EXISTS sources_objects_write ON storage.objects;
DROP POLICY IF EXISTS sources_objects_delete ON storage.objects;

CREATE POLICY sources_objects_read ON storage.objects FOR SELECT USING (
  CASE WHEN bucket_id = 'sources'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN public.has_subject_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','editor','viewer'])
    ELSE false END
);
CREATE POLICY sources_objects_write ON storage.objects FOR INSERT WITH CHECK (
  CASE WHEN bucket_id = 'sources'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN public.has_subject_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','editor'])
    ELSE false END
);
CREATE POLICY sources_objects_delete ON storage.objects FOR DELETE USING (
  CASE WHEN bucket_id = 'sources'
        AND (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN public.has_subject_role(((storage.foldername(name))[1])::uuid, ARRAY['owner','editor'])
    ELSE false END
);

-- RPC grants: authenticated only
REVOKE EXECUTE ON FUNCTION public.list_subject_members(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.upsert_subject_member(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_subject_members(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_subject_member(uuid, text, text) TO authenticated;
