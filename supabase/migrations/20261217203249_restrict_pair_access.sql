-- Only the trusted invite procedure can establish a pair.
revoke insert, update, delete on public.profiles, public.couples from public, anon, authenticated;
revoke insert (partner_id), update (partner_id) on public.profiles from public, anon, authenticated;
grant insert (id,name,avatar_url,couple_start_date,birthday,last_seen,invite_code,onboarding_done,public_key,encryption_version,mood,mood_at),
      update (id,name,avatar_url,couple_start_date,birthday,last_seen,invite_code,onboarding_done,public_key,encryption_version,mood,mood_at)
on public.profiles to authenticated;

create or replace function public.get_partner_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select other.id from public.profiles me
  join public.profiles other on other.id = me.partner_id and other.partner_id = me.id
  where me.id = auth.uid() and other.id <> me.id
$$;
revoke execute on function public.get_partner_id() from public, anon;
grant execute on function public.get_partner_id() to authenticated;

drop policy if exists select_shopping on public.shopping_items;
create policy select_shopping on public.shopping_items for select to authenticated
using (user_id = (select auth.uid()) or user_id = (select public.get_partner_id()));

do $$
declare t record;
begin
  for t in select c.relname from pg_class c where c.relnamespace='public'::regnamespace
    and c.relkind in ('r','p') and c.relrowsecurity and c.relowner=current_user::regrole
  loop
    execute format('revoke truncate, references, trigger on table public.%I from public, anon, authenticated',t.relname);
  end loop;
end $$;

-- Lock both profiles in a consistent order, then recheck the invitation.
create or replace function public.connect_partner_by_invite(p_invite_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  target uuid;
  partner public.profiles%rowtype;
  linked public.couples%rowtype;
begin
  if caller is null then raise exception 'Not authenticated'; end if;
  select id into target from public.profiles
    where invite_code=lower(trim(p_invite_code)) and partner_id is null
      and nullif(trim(p_invite_code),'') is not null limit 1;
  if target is null or target=caller then
    return jsonb_build_object('error','Приглашение недоступно');
  end if;
  perform id from public.profiles where id in (caller,target) order by id for update;
  if not exists (select 1 from public.profiles where id=caller and partner_id is null) then
    return jsonb_build_object('error','Профиль недоступен или уже в паре');
  end if;
  select * into partner from public.profiles where id=target and partner_id is null
    and invite_code=lower(trim(p_invite_code));
  if not found then return jsonb_build_object('error','Приглашение недоступно'); end if;
  insert into public.couples as existing (user_a,user_b,couple_start_date)
    values (least(caller,target),greatest(caller,target),partner.couple_start_date)
    on conflict(user_a,user_b) do update set
      couple_start_date=coalesce(existing.couple_start_date,excluded.couple_start_date), status='active'
    returning * into linked;
  update public.profiles set partner_id=case when id=caller then target else caller end
    where id in (caller,target);
  return jsonb_build_object('couple_id',linked.id,'partner_id',target,
    'partner_name',partner.name,'couple_start_date',linked.couple_start_date);
end $$;

create or replace function public.find_profile_by_invite_code(code text)
returns table(id uuid,name text,avatar_url text)
language sql stable security definer set search_path = '' as $$
  select p.id,p.name,p.avatar_url from public.profiles p
  where p.invite_code=lower(trim(code)) and nullif(trim(code),'') is not null
    and p.partner_id is null and p.id<>auth.uid()
    and exists(select 1 from public.profiles me where me.id=auth.uid() and me.partner_id is null)
  limit 1
$$;
revoke execute on function public.find_profile_by_invite_code(text), public.connect_partner_by_invite(text) from public,anon;
grant execute on function public.find_profile_by_invite_code(text), public.connect_partner_by_invite(text) to authenticated;
