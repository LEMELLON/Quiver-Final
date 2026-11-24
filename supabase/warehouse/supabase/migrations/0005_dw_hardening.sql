-- Views run as owner and bypass RLS; make them honour the caller's RLS (is_platform_admin()).
ALTER VIEW dw.v_top_features SET (security_invoker = true);
ALTER VIEW dw.v_learner_velocity SET (security_invoker = true);
ALTER VIEW dw.v_aqg_version_progress SET (security_invoker = true);

-- Rollup refresh is service-role only.
REVOKE EXECUTE ON FUNCTION dw.refresh_learning_velocity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION dw.refresh_learning_velocity() TO service_role;
