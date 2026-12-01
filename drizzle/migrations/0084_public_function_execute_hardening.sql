REVOKE EXECUTE ON FUNCTION public.caller_role() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.claude_estimate_cents(integer, integer, numeric, numeric) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.evolution_cloud_label_reset() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.evolution_directory_touch() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.evolution_treasury_journal_guard() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.neuro_immutable() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.omni_append_only() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.caller_role() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claude_estimate_cents(integer, integer, numeric, numeric) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.evolution_cloud_label_reset() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.evolution_directory_touch() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.evolution_treasury_journal_guard() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.neuro_immutable() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.omni_append_only() TO anon, authenticated, service_role;
