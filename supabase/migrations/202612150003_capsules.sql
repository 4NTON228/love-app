-- Both schedulers use the same transaction. A failed insert must not mark the letter sent.
create or replace function public.deliver_love_capsule(p_id uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  cap public.time_capsules%rowtype;
begin
  select * into cap from public.time_capsules where id = p_id and is_sent = false for update;
  if not found then return false; end if;
  if not exists (
    select from public.profiles a join public.profiles b on b.id = a.partner_id
    where a.id = cap.user_id and b.id = cap.partner_id and b.partner_id = a.id
  ) then return false; end if;
  if left(cap.message,8) = 'love:v1:' then
    insert into public.messages (user_id, text, is_encrypted, ciphertext)
      values (cap.user_id, null, true, substr(cap.message,9));
  else
    insert into public.messages (user_id, text) values (cap.user_id, '💌 Капсула времени' || chr(10) || cap.message);
  end if;
  update public.time_capsules set is_sent = true, sent_at = now() where id = cap.id;
  return true;
end $$;
revoke all on function public.deliver_love_capsule(uuid) from public,anon,authenticated;
grant execute on function public.deliver_love_capsule(uuid) to service_role;
