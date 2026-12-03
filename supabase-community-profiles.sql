-- Add profile customization fields and secure profile-image storage.
-- Run in the Supabase SQL Editor.

begin;

alter table public.profiles
  add column if not exists cover_photo text,
  add column if not exists community_role text,
  add column if not exists participation_reason text,
  add column if not exists cover_position text not null default '50% 50%',
  add column if not exists profile_picture_position text not null default '50% 50%';

alter table public.profiles enable row level security;

drop policy if exists "Admins update profiles" on public.profiles;
create policy "Admins update profiles" on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('profile-pictures', 'profile-pictures', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']),
  ('profile-covers', 'profile-covers', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can read community profile images" on storage.objects;
create policy "Public can read community profile images" on storage.objects
  for select to anon, authenticated
  using (bucket_id in ('profile-pictures', 'profile-covers'));

drop policy if exists "Admins manage community profile images" on storage.objects;
create policy "Admins manage community profile images" on storage.objects
  for all to authenticated
  using (
    bucket_id in ('profile-pictures', 'profile-covers')
    and public.is_admin()
  )
  with check (
    bucket_id in ('profile-pictures', 'profile-covers')
    and public.is_admin()
  );

drop policy if exists "Members upload own profile pictures" on storage.objects;
create policy "Members upload own profile pictures" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Members upload own profile covers" on storage.objects;
create policy "Members upload own profile covers" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'profile-covers'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Members delete own profile images" on storage.objects;
create policy "Members delete own profile images" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('profile-pictures', 'profile-covers')
    and owner_id = auth.uid()::text
  );

drop policy if exists "Enforce photo upload ownership" on storage.objects;
create policy "Enforce photo upload ownership" on storage.objects
  as restrictive
  for insert to public
  with check (
    bucket_id <> 'community-photos'
    or (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Enforce photo update ownership" on storage.objects;
create policy "Enforce photo update ownership" on storage.objects
  as restrictive
  for update to public
  using (
    bucket_id <> 'community-photos'
    or (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id <> 'community-photos'
    or (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Enforce photo delete ownership" on storage.objects;
create policy "Enforce photo delete ownership" on storage.objects
  as restrictive
  for delete to public
  using (
    bucket_id <> 'community-photos'
    or (storage.foldername(name))[1] = auth.uid()::text
  );

commit;
