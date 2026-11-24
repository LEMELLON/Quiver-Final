-- Service-role-only ingest helpers (called by the admin ingest route).
CREATE OR REPLACE FUNCTION dw.upsert_dim_users(p_rows jsonb)
RETURNS void
LANGUAGE sql
SET search_path = dw, pg_temp
AS $$
  INSERT INTO dw.dim_users (user_hash, last_active_at)
  SELECT r.user_hash, r.last_active_at
  FROM jsonb_to_recordset(p_rows) AS r(user_hash text, last_active_at timestamptz)
  ON CONFLICT (user_hash) DO UPDATE
    SET last_active_at = GREATEST(dw.dim_users.last_active_at, EXCLUDED.last_active_at);
$$;

CREATE OR REPLACE FUNCTION admin_ops.bump_watermarks(p_rows jsonb)
RETURNS void
LANGUAGE sql
SET search_path = admin_ops, pg_temp
AS $$
  INSERT INTO admin_ops.dw_sync_watermarks (stream_name, last_synced_at, rows_ingested)
  SELECT r.stream_name, now(), sum(r.n)
  FROM jsonb_to_recordset(p_rows) AS r(stream_name text, n bigint)
  GROUP BY r.stream_name
  ON CONFLICT (stream_name) DO UPDATE
    SET rows_ingested = admin_ops.dw_sync_watermarks.rows_ingested + EXCLUDED.rows_ingested,
        last_synced_at = now();
$$;

REVOKE EXECUTE ON FUNCTION dw.upsert_dim_users(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION dw.upsert_dim_users(jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION admin_ops.bump_watermarks(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION admin_ops.bump_watermarks(jsonb) TO service_role;

-- Admins may only log as themselves.
DROP POLICY IF EXISTS admin_audit_insert ON admin_ops.admin_audit_logs;
CREATE POLICY admin_audit_insert ON admin_ops.admin_audit_logs FOR INSERT
  WITH CHECK (admin_ops.is_platform_admin() AND admin_user_id = auth.uid());
