-- Grant schema/table access so PostgREST + authenticated admins (guarded by RLS) and service_role can query dw & admin_ops
GRANT USAGE ON SCHEMA dw, admin_ops TO authenticated, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA dw TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA admin_ops TO authenticated;
GRANT INSERT ON admin_ops.admin_audit_logs TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA dw, admin_ops TO service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA dw, admin_ops TO service_role;
GRANT EXECUTE ON FUNCTION admin_ops.is_platform_admin() TO authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA dw GRANT SELECT ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA dw, admin_ops GRANT ALL ON TABLES TO service_role;
