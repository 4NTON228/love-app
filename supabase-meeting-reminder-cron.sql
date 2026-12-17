-- Configuration is now centralized in supabase/reminder-schedules.sql.
-- See REMINDERS-SETUP.md for the migration and Vault requirements.
-- Inspect metadata only. Never display the command or its credentials.
select jobname, schedule, active from cron.job where jobname = 'meeting-reminder';
