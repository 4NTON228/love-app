-- Deploy the signed URL reader before this step. Then switch the "photos"
-- bucket to private through Storage settings. RLS alone cannot disable public URLs.
-- No files are moved or removed. Snapshot the original audience just once.
create schema if not exists love_internal;
revoke all on schema love_internal from public, anon;
grant usage on schema love_internal to authenticated;
-- Only read records the signed-in user can still see. Removing a post or
-- replacing an avatar also revokes the ability to issue new signed URLs.
create or replace view love_internal.live_legacy_refs with (security_invoker=true) as
  select id as uid, avatar_url as ref from public.profiles
  union all select user_id, unnest(array[photo_url,thumb_url]) from public.moments
  union all select user_id, unnest(array[photo_url,thumb_url]) from public.calendar_events
  union all select user_id, unnest(array[photo_url,thumb_url,audio_url,video_url]) from public.messages;
revoke all on love_internal.live_legacy_refs from public, anon, authenticated;
grant select on love_internal.live_legacy_refs to authenticated;

do $$
begin
  if to_regclass('love_internal.legacy_media') is null then
    create table love_internal.legacy_media (
      path text primary key,
      owner_id text not null,
      viewer_id uuid not null references auth.users(id) on delete cascade
    );
    insert into love_internal.legacy_media (path,owner_id,viewer_id)
    select distinct obj.name,obj.owner_id,partner.id
    from love_internal.live_legacy_refs links
    join public.profiles me on me.id=links.uid
    join public.profiles partner on partner.id=me.partner_id and partner.partner_id=me.id
    join storage.objects obj on obj.bucket_id='photos' and obj.owner_id=links.uid::text
      and obj.name=split_part(split_part(links.ref,'/storage/v1/object/public/photos/',2),'?',1)
    where links.ref like 'https://%/storage/v1/object/public/photos/%';
  end if;
end $$;

alter table love_internal.legacy_media enable row level security;
revoke all on love_internal.legacy_media from public, anon, authenticated;
grant select on love_internal.legacy_media to authenticated;
drop policy if exists current_viewer on love_internal.legacy_media;
create policy current_viewer on love_internal.legacy_media for select to authenticated using (
  viewer_id = (select auth.uid()) and exists (
    select 1 from public.profiles me join public.profiles partner on partner.id=me.partner_id
    where me.id = (select auth.uid()) and partner.partner_id=me.id
      and partner.id::text=legacy_media.owner_id
      and exists (
        select 1 from love_internal.live_legacy_refs links
        where links.uid=partner.id and links.ref like 'https://%/storage/v1/object/public/photos/%'
          and split_part(split_part(links.ref,'/storage/v1/object/public/photos/',2),'?',1)=legacy_media.path
      )
  )
);

-- No new writes to the retired bucket. Existing files are available to their
-- uploader; only referenced objects can be shared with the original partner.
drop policy if exists upload_photos on storage.objects;
drop policy if exists view_photos on storage.objects;
drop policy if exists legacy_photos_read on storage.objects;
create policy legacy_photos_read on storage.objects for select to authenticated using (
  bucket_id='photos' and (owner_id=(select auth.uid())::text or exists (
    select 1 from love_internal.legacy_media m
    where m.path=storage.objects.name and m.owner_id=storage.objects.owner_id
  ))
);

-- Avatars can be set before pairing. Only the owner's current avatar is shared.
drop policy if exists current_pair_avatar on storage.objects;
create policy current_pair_avatar on storage.objects for select to authenticated using (
  bucket_id='pair-media' and name like '%/solo/avatar-%' and exists (
    select 1 from public.profiles me join public.profiles partner on partner.id=me.partner_id
    where me.id=(select auth.uid()) and partner.partner_id=me.id
      and partner.id::text=storage.objects.owner_id
      and partner.avatar_url='pair-media:' || storage.objects.name
  )
);
