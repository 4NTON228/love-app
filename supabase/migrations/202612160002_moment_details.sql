-- Optional story details. Keep original upload timestamps and existing rows intact.
alter table public.moments
  add column if not exists memory_date date,
  add column if not exists place text;
