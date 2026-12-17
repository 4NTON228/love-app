-- The random scheduler secret stays in Vault. Only the Edge Function service
-- role can compare its SHA-256 digest. Never grant this to client roles.
create table if not exists public.love_job_auth (
  job text primary key check (job = 'reminders'),
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$')
);
alter table public.love_job_auth enable row level security;
revoke all on public.love_job_auth from public, anon, authenticated, service_role;
grant select on public.love_job_auth to service_role;
