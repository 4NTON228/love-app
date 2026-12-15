-- Only the requested action is available to the other member of a mutual pair.
-- No additional table-level UPDATE policies are needed.
create or replace function public.love_plan_done(p_id uuid, p_done boolean)
returns public.plans language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  result public.plans;
begin
  if actor is null or p_done is null then raise exception 'Invalid request'; end if;
  update public.plans p set completed = p_done,
    completed_at = case when p_done then coalesce(p.completed_at,now()) else null end
  where p.id = p_id and (p.user_id = actor or exists (
    select 1 from public.profiles a join public.profiles b on b.id = a.partner_id
    where a.id = actor and b.partner_id = actor and b.id = p.user_id
  )) returning p.* into result;
  if not found then raise exception 'Plan unavailable'; end if;
  return result;
end $$;

create or replace function public.love_chat_read(p_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  affected integer;
begin
  if actor is null or cardinality(p_ids) > 200 then raise exception 'Invalid request'; end if;
  update public.messages m set read_at = now()
  where m.id = any(p_ids) and m.read_at is null and m.user_id <> actor and exists (
    select 1 from public.profiles a join public.profiles b on b.id = a.partner_id
    where a.id = actor and b.partner_id = actor and b.id = m.user_id
  );
  get diagnostics affected = row_count;
  return affected;
end $$;

create or replace function public.love_chat_action(p_id uuid, p_action text, p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  reacts jsonb;
  people jsonb;
  pinned boolean;
begin
  if actor is null or p_enabled is null then raise exception 'Invalid request'; end if;
  select coalesce(m.reactions,'{}'::jsonb), m.is_pinned into reacts, pinned
  from public.messages m where m.id = p_id and (m.user_id = actor or exists (
    select 1 from public.profiles a join public.profiles b on b.id = a.partner_id
    where a.id = actor and b.partner_id = actor and b.id = m.user_id
  )) for update;
  if not found then raise exception 'Message unavailable'; end if;
  if p_action = 'pin' then
    pinned := p_enabled;
    update public.messages set is_pinned = pinned where id = p_id;
  elsif p_action in ('❤️','🔥','😍','😂','👍','💔') then
    people := coalesce(reacts->p_action, '[]'::jsonb) - actor::text;
    if p_enabled then people := people || jsonb_build_array(actor::text); end if;
    reacts := case when jsonb_array_length(people) = 0 then reacts - p_action
                   else jsonb_set(reacts, array[p_action], people) end;
    update public.messages set reactions = reacts where id = p_id;
  else
    raise exception 'Unknown action';
  end if;
  return jsonb_build_object('reactions', reacts, 'is_pinned', pinned);
end $$;

revoke all on function public.love_plan_done(uuid,boolean), public.love_chat_read(uuid[]),
 public.love_chat_action(uuid,text,boolean) from public, anon;
grant execute on function public.love_plan_done(uuid,boolean), public.love_chat_read(uuid[]),
 public.love_chat_action(uuid,text,boolean) to authenticated;
