ALTER FUNCTION public.activation_effective(text) RENAME TO activation_effective_impl;
ALTER FUNCTION public.jackboy_manual_blocked() RENAME TO jackboy_manual_blocked_impl;
ALTER FUNCTION public.omni_stop_engaged() RENAME TO omni_stop_engaged_impl;
ALTER FUNCTION public.jackboy_safety_clear() RENAME TO jackboy_safety_clear_impl;
ALTER FUNCTION public.activation_autonomy_authorized() RENAME TO activation_autonomy_authorized_impl;
REVOKE EXECUTE ON FUNCTION public.activation_effective_impl(text), public.jackboy_manual_blocked_impl(), public.omni_stop_engaged_impl(), public.jackboy_safety_clear_impl(), public.activation_autonomy_authorized_impl() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activation_effective_impl(text), public.jackboy_manual_blocked_impl(), public.omni_stop_engaged_impl(), public.jackboy_safety_clear_impl(), public.activation_autonomy_authorized_impl() TO service_role;

CREATE FUNCTION public.activation_effective(_kind text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(auth.role(),'') IN ('authenticated','anon') AND NOT coalesce(public.is_razul_owner(), false) THEN false
  ELSE public.activation_effective_impl(_kind) END $$;
CREATE FUNCTION public.jackboy_manual_blocked() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(auth.role(),'') IN ('authenticated','anon') AND NOT coalesce(public.is_razul_owner(), false) THEN true
  ELSE public.jackboy_manual_blocked_impl() END $$;
CREATE FUNCTION public.omni_stop_engaged() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(auth.role(),'') IN ('authenticated','anon') AND NOT coalesce(public.is_razul_owner(), false) THEN true
  ELSE public.omni_stop_engaged_impl() END $$;
CREATE FUNCTION public.jackboy_safety_clear() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(auth.role(),'') IN ('authenticated','anon') AND NOT coalesce(public.is_razul_owner(), false) THEN false
  ELSE public.jackboy_safety_clear_impl() END $$;
CREATE FUNCTION public.activation_autonomy_authorized() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(auth.role(),'') IN ('authenticated','anon') AND NOT coalesce(public.is_razul_owner(), false) THEN false
  ELSE public.activation_autonomy_authorized_impl() END $$;
REVOKE EXECUTE ON FUNCTION public.activation_effective(text), public.jackboy_manual_blocked(), public.omni_stop_engaged(), public.jackboy_safety_clear(), public.activation_autonomy_authorized() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.activation_effective(text), public.jackboy_manual_blocked(), public.omni_stop_engaged(), public.jackboy_safety_clear(), public.activation_autonomy_authorized() TO authenticated, service_role;