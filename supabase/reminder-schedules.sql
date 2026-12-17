-- Optional manual step, separate from the media migration. No secrets in SQL.
-- Use a separate random 32-byte hex token in Vault
-- (name love_reminder_token, at least 32 characters). Store the matching project
-- origin, without a trailing slash, in Vault as love_reminder_origin.
-- Run the reminder_verifier migration first. Check both versions
-- of the Edge Functions are ready and deploy them in the same maintenance window.
do $configure$
declare
  origin text;
  name_of_job text;
  job_id bigint;
begin
  select decrypted_secret into strict origin from vault.decrypted_secrets
    where name = 'love_reminder_origin';
  if origin is null or origin !~ '^https://[a-z0-9]+[.]supabase[.]co$' or not exists (
    select 1 from vault.decrypted_secrets
    where name = 'love_reminder_token' and length(decrypted_secret) between 32 and 128
      and decrypted_secret ~ '^[A-Za-z0-9_-]+$'
  ) then
    raise exception 'Check reminder Vault settings';
  end if;
  insert into public.love_job_auth(job, fingerprint)
  select 'reminders',encode(sha256(convert_to(decrypted_secret,'UTF8')),'hex')
  from vault.decrypted_secrets where name='love_reminder_token'
  on conflict (job) do update set fingerprint=excluded.fingerprint;
  foreach name_of_job in array array['daily-reminders','meeting-reminder'] loop
    select jobid into strict job_id from cron.job
      where jobname = name_of_job and active and
        position(origin || '/functions/v1/' || name_of_job in command) > 0;
    perform cron.alter_job(job_id, command := format($job$
      select net.http_post(
        url := %L,
        headers := jsonb_build_object('Content-Type','application/json',
          'x-cron-secret',(select decrypted_secret from vault.decrypted_secrets
            where name = 'love_reminder_token')),
        body := '{}'::jsonb,
        timeout_milliseconds := 20000
      );
    $job$, origin || '/functions/v1/' || name_of_job));
  end loop;
end
$configure$;
