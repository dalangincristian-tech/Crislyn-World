-- Add reversible community-profile archiving without deleting linked records.
-- Run in the Supabase SQL Editor.

begin;

alter table public.profiles
  add column if not exists is_archived boolean not null default false;

create index if not exists profiles_is_archived_idx
  on public.profiles (is_archived);

alter table public.profiles enable row level security;

drop policy if exists "Admins update profiles" on public.profiles;
create policy "Admins update profiles" on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

commit;
