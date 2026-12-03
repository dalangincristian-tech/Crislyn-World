-- Run once in the Supabase SQL Editor to enable administrator content editing.
-- These policies supplement supabase-schema.sql without changing its definitions.

drop policy if exists "Admins manage stories" on public.stories;
create policy "Admins manage stories" on public.stories
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

drop policy if exists "Admins manage community images" on storage.objects;
create policy "Admins manage community images" on storage.objects
for all to authenticated
using (
  bucket_id in ('profile-pictures', 'tree-images', 'monitoring-photos', 'story-images')
  and public.is_admin()
)
with check (
  bucket_id in ('profile-pictures', 'tree-images', 'monitoring-photos', 'story-images')
  and public.is_admin()
);

drop policy if exists "Members upload their own files" on storage.objects;
create policy "Members upload their own files" on storage.objects
for insert to authenticated
with check (
  bucket_id in ('profile-pictures', 'tree-images', 'story-images')
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Members update their own files" on storage.objects;
create policy "Members update their own files" on storage.objects
for update to authenticated
using (
  bucket_id in ('profile-pictures', 'tree-images', 'story-images')
  and owner_id = auth.uid()::text
)
with check (
  bucket_id in ('profile-pictures', 'tree-images', 'story-images')
  and owner_id = auth.uid()::text
);

drop policy if exists "Members delete their own files" on storage.objects;
create policy "Members delete their own files" on storage.objects
for delete to authenticated
using (
  bucket_id in ('profile-pictures', 'tree-images', 'story-images')
  and owner_id = auth.uid()::text
);
