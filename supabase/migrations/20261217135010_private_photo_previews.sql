-- Service-generated thumbnails in the private, read-only legacy bucket.
-- Freeze the list of sources. Never let a user attach a foreign file by URL.
create table love_internal.preview_sources (
  path text primary key,
  owner_id text not null,
  foreign key (path) references love_internal.legacy_media(path) on delete cascade
);
alter table love_internal.preview_sources enable row level security;
revoke all on love_internal.preview_sources from public, anon, authenticated;
grant select on love_internal.preview_sources to authenticated;

insert into love_internal.preview_sources (path,owner_id)
select distinct m.path,m.owner_id from love_internal.legacy_media m
join (
  select id as uid,avatar_url as ref from public.profiles
  union all
  select user_id,photo_url from public.moments where thumb_url is null
) sources on m.owner_id=sources.uid::text
  and sources.ref like 'https://%/storage/v1/object/public/photos/%'
  and m.path=split_part(split_part(sources.ref,'/storage/v1/object/public/photos/',2),'?',1)
where m.path not like 'small-v1/%';

-- For the original partner the existing legacy_media RLS still checks both
-- membership directions and the live reference at every signing request.
create policy preview_audience on love_internal.preview_sources for select to authenticated using (
  owner_id=(select auth.uid())::text or exists (
    select 1 from love_internal.legacy_media m
    where m.path=preview_sources.path and m.owner_id=preview_sources.owner_id
  )
);
create policy legacy_previews_read on storage.objects for select to authenticated using (
  bucket_id='photos' and name like 'small-v1/%' and exists (
    select 1 from love_internal.preview_sources p
    where storage.objects.name='small-v1/' || p.path || '.jpg'
  )
);
