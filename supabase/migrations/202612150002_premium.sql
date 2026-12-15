-- The user reads their own status. Payment changes go through the server.
revoke insert, update, delete, truncate on public.subscriptions, public.payment_events from public, anon, authenticated;
grant select, insert, update on public.subscriptions, public.payment_events to service_role;
create index if not exists payment_events_lookup on public.payment_events (yk_payment_id, event_type);

create or replace function public.record_love_payment(
  p_payment text, p_user uuid, p_plan text, p_amount integer, p_event text
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_payment is null or p_payment = '' or p_user is null or p_plan is null or p_amount is null
    or p_plan not in ('premium','premium_yearly')
    or p_amount <> (case when p_plan = 'premium' then 299 else 2490 end)
    or p_event is null or p_event not in ('payment.succeeded','payment.canceled')
  then raise exception 'Invalid payment details'; end if;

  -- Serialize retries without modifying existing payment history.
  perform pg_advisory_xact_lock(hashtextextended(p_payment, 0));
  if exists (select from public.payment_events where yk_payment_id = p_payment and event_type = p_event)
    or exists (select from public.subscriptions where yk_payment_id = p_payment and status in ('active','cancelled'))
  then return false; end if;
  insert into public.payment_events (user_id,yk_payment_id,event_type,amount_rub)
    values (p_user,p_payment,p_event,p_amount);
  if p_event = 'payment.canceled' then return true; end if;

  insert into public.subscriptions as s
    (user_id,status,plan,price_rub,yk_payment_id,started_at,expires_at,updated_at)
  values (p_user,'active',p_plan,p_amount,p_payment,now(),
    now() + case when p_plan = 'premium' then interval '1 month' else interval '1 year' end,now())
  on conflict (user_id) do update set
    status = 'active', plan = excluded.plan, price_rub = excluded.price_rub,
    yk_payment_id = excluded.yk_payment_id, cancelled_at = null, updated_at = now(),
    started_at = case when s.expires_at > now() and s.status in ('active','cancelled') then s.started_at else now() end,
    expires_at = (case when s.expires_at > now() and s.status in ('active','cancelled') then s.expires_at else now() end)
      + case when excluded.plan = 'premium' then interval '1 month' else interval '1 year' end;
  return true;
end $$;

revoke all on function public.record_love_payment(text,uuid,text,integer,text) from public,anon,authenticated;
grant execute on function public.record_love_payment(text,uuid,text,integer,text) to service_role;
