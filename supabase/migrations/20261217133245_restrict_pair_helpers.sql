-- These helper RPCs need a signed-in user. Preserve the caller permissions
-- used by RLS, the call credential endpoint and server-side maintenance.
revoke execute on function public.get_partner_id() from public, anon;
revoke execute on function public.get_couple_id() from public, anon;
grant execute on function public.get_partner_id() to authenticated, service_role;
grant execute on function public.get_couple_id() to authenticated, service_role;
-- The profile trigger calls built-ins only.
alter function public.generate_invite_code() set search_path = pg_catalog, pg_temp;
