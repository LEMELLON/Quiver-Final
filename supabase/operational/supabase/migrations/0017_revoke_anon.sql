-- Anon has no policies/RPCs needing these; authenticated (RLS evaluation + editor RPC) keeps access.
REVOKE EXECUTE ON FUNCTION public.has_subject_role(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_subject_role(uuid, text[]) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.upsert_variant_answer_key(uuid, int, int[], text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_variant_answer_key(uuid, int, int[], text[], text) TO authenticated;
