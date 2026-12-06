-- Operational DB (Project 1): Append-Only Audit Logs & Integrity Hardening
-- Matches IT EL 5 Security & Audit Requirements (read-only audit trail + tamper-proof triggers)

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  entity text NOT NULL,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_entity_time
  ON public.audit_logs (actor_id, entity, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.audit_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;

DROP POLICY IF EXISTS audit_logs_select_own ON public.audit_logs;
CREATE POLICY audit_logs_select_own
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (actor_id = auth.uid());

CREATE OR REPLACE FUNCTION public.protect_audit_logs()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_protect_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.protect_audit_logs();

CREATE OR REPLACE FUNCTION public.audit_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entity_id uuid;
  v_before jsonb := NULL;
  v_after jsonb := NULL;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_after := to_jsonb(NEW);
    v_entity_id := NULLIF(v_after->>'id', '')::uuid;
  ELSIF TG_OP = 'UPDATE' THEN
    v_before := to_jsonb(OLD);
    v_after := to_jsonb(NEW);
    v_entity_id := NULLIF(COALESCE(v_after->>'id', v_before->>'id'), '')::uuid;
  ELSIF TG_OP = 'DELETE' THEN
    v_before := to_jsonb(OLD);
    v_entity_id := NULLIF(v_before->>'id', '')::uuid;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, entity, entity_id, before_data, after_data)
  VALUES (auth.uid(), TG_OP, TG_TABLE_NAME, v_entity_id, v_before, v_after);

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_subjects ON public.subjects;
CREATE TRIGGER trg_audit_subjects
  AFTER INSERT OR UPDATE OR DELETE ON public.subjects
  FOR EACH ROW EXECUTE FUNCTION public.audit_change();

DROP TRIGGER IF EXISTS trg_audit_quizzes ON public.quizzes;
CREATE TRIGGER trg_audit_quizzes
  AFTER INSERT OR UPDATE OR DELETE ON public.quizzes
  FOR EACH ROW EXECUTE FUNCTION public.audit_change();

DROP TRIGGER IF EXISTS trg_audit_questions ON public.questions;
CREATE TRIGGER trg_audit_questions
  AFTER INSERT OR UPDATE OR DELETE ON public.questions
  FOR EACH ROW EXECUTE FUNCTION public.audit_change();

DROP TRIGGER IF EXISTS trg_audit_question_attempts ON public.question_attempts;
CREATE TRIGGER trg_audit_question_attempts
  AFTER INSERT OR UPDATE OR DELETE ON public.question_attempts
  FOR EACH ROW EXECUTE FUNCTION public.audit_change();
