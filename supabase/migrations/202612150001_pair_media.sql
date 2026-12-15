-- New private files only. Existing public URLs remain readable during migration.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pair-media', 'pair-media', false, 52428800, array['image/jpeg','image/gif','application/octet-stream'])
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from storage.buckets where id = 'pair-media' and public) then
    raise exception 'pair-media must be a private bucket';
  end if;
end $$;

-- Keys are uploader UUID / original recipient UUID (or solo) / random UUID.
-- A newly connected partner must not inherit another pair's pictures.
drop policy if exists pair_media_add on storage.objects;
create policy pair_media_add on storage.objects for insert to authenticated
with check (
  bucket_id = 'pair-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and array_length(storage.foldername(name), 1) = 2
  and ((storage.foldername(name))[2] = 'solo' or exists (
    select 1 from public.profiles me join public.profiles partner on partner.id = me.partner_id
    where me.id = (select auth.uid()) and partner.partner_id = me.id
      and partner.id::text = (storage.foldername(storage.objects.name))[2]
  ))
);

drop policy if exists pair_media_view on storage.objects;
create policy pair_media_view on storage.objects for select to authenticated
using (
  bucket_id = 'pair-media' and (
    owner_id = (select auth.uid())::text
    or (
      (storage.foldername(name))[2] = (select auth.uid())::text and exists (
        select 1 from public.profiles me join public.profiles partner on partner.id = me.partner_id
        where me.id = (select auth.uid()) and partner.partner_id = me.id
          and partner.id::text = storage.objects.owner_id
      )
    )
  )
);

drop policy if exists pair_media_remove on storage.objects;
create policy pair_media_remove on storage.objects for delete to authenticated
using (bucket_id = 'pair-media' and owner_id = (select auth.uid())::text);
