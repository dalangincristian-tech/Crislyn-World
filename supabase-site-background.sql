-- Enable admin-managed page backgrounds and dashboard photos.
-- Run in the Supabase SQL Editor.

begin;

alter table public.profiles enable row level security;

drop policy if exists "Admins update profiles" on public.profiles;
create policy "Admins update profiles" on public.profiles
  for update to authenticated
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

drop policy if exists "Members upload own profile pictures" on storage.objects;
create policy "Members upload own profile pictures" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create table if not exists public.site_settings (
  setting_key text primary key,
  media_path text,
  media_type text check (media_type in ('image', 'video')),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- The app stores the page background under "background" and the dashboard photo under "dashboard_hero".
alter table public.site_settings enable row level security;

drop policy if exists "Public can read site settings" on public.site_settings;
create policy "Public can read site settings" on public.site_settings
  for select to anon, authenticated
  using (true);

drop policy if exists "Admins manage site settings" on public.site_settings;
create policy "Admins manage site settings" on public.site_settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'site-media',
  'site-media',
  true,
  26214400,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can read site background media" on storage.objects;
create policy "Public can read site background media" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'site-media');

drop policy if exists "Admins manage site background media" on storage.objects;
create policy "Admins manage site background media" on storage.objects
  for all to authenticated
  using (bucket_id = 'site-media' and public.is_admin())
  with check (bucket_id = 'site-media' and public.is_admin());

commit;
