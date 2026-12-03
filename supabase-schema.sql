-- Crislyn World Supabase schema
-- Run in the Supabase SQL editor. Review and adjust administrator assignments.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key,
  full_name text not null,
  email text,
  profile_picture text,
  bio text,
  role text not null default 'member' check (role in ('member','admin')),
  tree_interests text,
  location text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Profiles include founding student contributors who may not have login accounts.
alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles alter column email drop not null;

create table if not exists public.trees (
  id uuid primary key default gen_random_uuid(),
  tree_number text not null unique,
  common_name text,
  scientific_name text,
  family text,
  description text,
  environmental_benefits text,
  science_references text,
  planting_location text,
  date_planted date,
  planted_by uuid references public.profiles(id) on delete set null,
  tree_image text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.trees
  add column if not exists environmental_benefits text,
  add column if not exists science_references text,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists planting_address text,
  add column if not exists location_description text,
  add column if not exists google_maps_url text,
  add column if not exists location_updated_at timestamptz;

alter table public.trees
  drop constraint if exists trees_planted_by_fkey,
  add constraint trees_planted_by_fkey foreign key (planted_by) references public.profiles(id) on delete set null;

create table if not exists public.tree_members (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  tree_id uuid not null references public.trees(id) on delete cascade,
  contribution_type text,
  joined_at timestamptz not null default now(),
  unique(profile_id, tree_id)
);

create table if not exists public.tree_stories (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null unique references public.trees(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.tree_photos (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null references public.trees(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  photo_url text not null,
  caption text,
  created_at timestamptz not null default now()
);

create table if not exists public.monitoring_logs (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null references public.trees(id) on delete cascade,
  recorded_by uuid not null references public.profiles(id) on delete cascade,
  observation_date date not null,
  tree_height numeric,
  trunk_diameter numeric,
  leaf_condition text,
  overall_condition text,
  weather_event text not null default 'not_recorded',
  weather_is_simulated boolean not null default false,
  observations text,
  photo_url text,
  created_at timestamptz not null default now(),
  constraint monitoring_logs_weather_event_values
    check (weather_event in ('not_recorded', 'normal', 'light_rain', 'heavy_rain', 'strong_wind', 'recovery_after_rain'))
);

create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  content text not null,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.story_interactions (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  interaction_type text not null default 'like',
  created_at timestamptz not null default now(),
  unique(story_id, profile_id)
);

create table if not exists public.story_comments (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  comment text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles(id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    new.email
  )
  on conflict (id) do update set
    full_name = excluded.full_name,
    email = excluded.email,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert or update of email on auth.users
for each row execute function public.handle_new_user();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin'); $$;

create or replace function public.protect_profile_role()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.role is distinct from old.role
    and current_user not in ('postgres', 'service_role')
    and not public.is_admin() then
    raise exception 'Only an administrator can change profile roles.';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_profile_role on public.profiles;
create trigger protect_profile_role
before update of role on public.profiles
for each row execute function public.protect_profile_role();

alter table public.profiles enable row level security;
alter table public.trees enable row level security;
alter table public.tree_members enable row level security;
alter table public.tree_stories enable row level security;
alter table public.tree_photos enable row level security;
alter table public.monitoring_logs enable row level security;
alter table public.stories enable row level security;
alter table public.story_interactions enable row level security;
alter table public.story_comments enable row level security;

drop policy if exists "Public profiles are readable" on public.profiles;
create policy "Public profiles are readable" on public.profiles for select using (true);
drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile" on public.profiles for update using (auth.uid() = id and role = 'member') with check (auth.uid() = id and role = 'member');
drop policy if exists "Admins update profiles" on public.profiles;
create policy "Admins update profiles" on public.profiles for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists "Users insert their own profile" on public.profiles;
create policy "Users insert their own profile" on public.profiles for insert with check (auth.uid() = id and role = 'member');

drop policy if exists "Public trees are readable" on public.trees;
create policy "Public trees are readable" on public.trees for select using (true);
drop policy if exists "Admins manage trees" on public.trees;
create policy "Admins manage trees" on public.trees for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public tree members are readable" on public.tree_members;
create policy "Public tree members are readable" on public.tree_members for select using (true);
drop policy if exists "Members manage their tree links" on public.tree_members;
create policy "Members manage their tree links" on public.tree_members for all using (auth.uid() = profile_id) with check (auth.uid() = profile_id);

drop policy if exists "Public tree stories are readable" on public.tree_stories;
create policy "Public tree stories are readable" on public.tree_stories for select using (true);
drop policy if exists "Admins manage tree stories" on public.tree_stories;
create policy "Admins manage tree stories" on public.tree_stories for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public tree photos are readable" on public.tree_photos;
create policy "Public tree photos are readable" on public.tree_photos for select using (true);
drop policy if exists "Admins manage tree photos" on public.tree_photos;
create policy "Admins manage tree photos" on public.tree_photos for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public monitoring logs are readable" on public.monitoring_logs;
create policy "Public monitoring logs are readable" on public.monitoring_logs for select using (true);
drop policy if exists "Members insert their monitoring logs" on public.monitoring_logs;
create policy "Members insert their monitoring logs" on public.monitoring_logs for insert with check (auth.uid() = recorded_by);
drop policy if exists "Members update their monitoring logs" on public.monitoring_logs;
create policy "Members update their monitoring logs" on public.monitoring_logs for update using (auth.uid() = recorded_by) with check (auth.uid() = recorded_by);
drop policy if exists "Members delete their monitoring logs" on public.monitoring_logs;
create policy "Members delete their monitoring logs" on public.monitoring_logs for delete using (auth.uid() = recorded_by);
drop policy if exists "Admins manage monitoring logs" on public.monitoring_logs;
create policy "Admins manage monitoring logs" on public.monitoring_logs for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public stories are readable" on public.stories;
create policy "Public stories are readable" on public.stories for select using (true);
drop policy if exists "Members insert stories" on public.stories;
create policy "Members insert stories" on public.stories for insert with check (auth.uid() = profile_id);
drop policy if exists "Members update stories" on public.stories;
create policy "Members update stories" on public.stories for update using (auth.uid() = profile_id) with check (auth.uid() = profile_id);
drop policy if exists "Members delete stories" on public.stories;
create policy "Members delete stories" on public.stories for delete using (auth.uid() = profile_id);

drop policy if exists "Public story interactions are readable" on public.story_interactions;
create policy "Public story interactions are readable" on public.story_interactions for select using (true);
drop policy if exists "Members manage their interactions" on public.story_interactions;
create policy "Members manage their interactions" on public.story_interactions for all using (auth.uid() = profile_id) with check (auth.uid() = profile_id);

drop policy if exists "Public story comments are readable" on public.story_comments;
create policy "Public story comments are readable" on public.story_comments for select using (true);
drop policy if exists "Members insert comments" on public.story_comments;
create policy "Members insert comments" on public.story_comments for insert with check (auth.uid() = profile_id);
drop policy if exists "Members update comments" on public.story_comments;
create policy "Members update comments" on public.story_comments for update using (auth.uid() = profile_id) with check (auth.uid() = profile_id);
drop policy if exists "Members delete comments" on public.story_comments;
create policy "Members delete comments" on public.story_comments for delete using (auth.uid() = profile_id);

create or replace function public.assign_tree_number()
returns trigger
language plpgsql
security invoker
as $$
declare
  next_number integer;
begin
  if coalesce(trim(new.tree_number), '') = '' then
    select count(*) + 1 into next_number from public.trees;
    new.tree_number := 'Tree No. ' || lpad(next_number::text, 3, '0');
  end if;
  return new;
end;
$$;

drop trigger if exists before_tree_number on public.trees;
create trigger before_tree_number
before insert on public.trees
for each row execute function public.assign_tree_number();

insert into public.profiles (id, full_name, email, role, bio)
values
  ('00000000-0000-4000-8000-000000000001', 'Cristian Evangelista', null, 'member', null),
  ('00000000-0000-4000-8000-000000000002', 'Krizzylyn Solacito', null, 'member', null)
on conflict (id) do nothing;

insert into public.trees (
  id, tree_number, common_name, scientific_name, family, description,
  environmental_benefits, science_references, planted_by
)
values
  (
    '00000000-0000-4000-8000-000000000101',
    'Tree 01',
    'Calamansi',
    'Citrus × microcarpa',
    'Rutaceae',
    'NC State Extension describes calamansi (calamondin) as a small evergreen citrus tree or large shrub. Its acidic fruit is used in drinks and as a food flavoring, and the species is grown commercially in the Philippines.',
    'Food and garden value: the edible fruit can contribute to household food use. No carbon-storage or biodiversity measurements have been made for this planting, so none are claimed.',
    E'NC State Extension, Plant Toolbox. “Citrus × microcarpa.” https://plants.ces.ncsu.edu/plants/citrus-x-microcarpa/\nGBIF Secretariat. GBIF Backbone Taxonomy: “Citrus × microcarpa Bunge.” https://api.gbif.org/v1/species/3831218',
    '00000000-0000-4000-8000-000000000001'
  ),
  (
    '00000000-0000-4000-8000-000000000102',
    'Tree 02',
    'Mahogany',
    'Swietenia macrophylla',
    'Meliaceae',
    'Swietenia macrophylla is a tropical timber tree in the Meliaceae family. GBIF distribution records include its native range in the Americas and record its presence in the Philippines as introduced. GBIF also aggregates an IUCN Red List record with status Endangered.',
    'This species is not native to the Philippines. Its conservation value depends on context: this planted tree should not be counted as restoration of native Philippine forest. No carbon or biodiversity impact has been measured for this individual tree.',
    E'Krisnawati, H., Kallio, M., & Kanninen, M. (2011). Swietenia macrophylla King: Ecology, silviculture and productivity. CIFOR. https://doi.org/10.17528/cifor/003395\nGBIF Secretariat. GBIF Backbone Taxonomy: “Swietenia macrophylla G.King.” https://api.gbif.org/v1/species/3190484\nGBIF Secretariat. Distribution record aggregating IUCN threat status. https://api.gbif.org/v1/species/3190484/distributions?limit=100&offset=20\nGBIF Secretariat. Distribution records identifying Philippines presence as introduced. https://api.gbif.org/v1/species/3190484/distributions?limit=100&offset=100',
    '00000000-0000-4000-8000-000000000002'
  )
on conflict (id) do update set
  description = case
    when public.trees.description is null
      or public.trees.description = 'Founding tree contribution. Planting date, location, and additional tree information can be added by an administrator.'
      then excluded.description
    else public.trees.description
  end,
  family = coalesce(public.trees.family, excluded.family),
  environmental_benefits = coalesce(public.trees.environmental_benefits, excluded.environmental_benefits),
  science_references = coalesce(public.trees.science_references, excluded.science_references);

insert into public.tree_members (profile_id, tree_id, contribution_type)
values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'Tree planting'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000102', 'Tree planting')
on conflict (profile_id, tree_id) do nothing;

-- After creating the administrator's Supabase Auth account, promote it with:
-- update public.profiles set role = 'admin' where email = 'your-admin-email@example.com';

insert into storage.buckets(id, name, public)
values
  ('profile-pictures','profile-pictures',true),
  ('tree-images','tree-images',true),
  ('monitoring-photos','monitoring-photos',true),
  ('story-images','story-images',true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "Public can read community images" on storage.objects;
create policy "Public can read community images" on storage.objects for select using (
  bucket_id in ('profile-pictures','tree-images','monitoring-photos','story-images')
);
drop policy if exists "Members upload their own files" on storage.objects;
create policy "Members upload their own files" on storage.objects for insert
to authenticated
with check (
  bucket_id in ('profile-pictures','tree-images','monitoring-photos','story-images')
  and (storage.foldername(name))[1] = auth.uid()::text
);
drop policy if exists "Members update their own files" on storage.objects;
create policy "Members update their own files" on storage.objects for update
to authenticated
using (owner_id = auth.uid()::text)
with check (owner_id = auth.uid()::text);
drop policy if exists "Members delete their own files" on storage.objects;
create policy "Members delete their own files" on storage.objects for delete
to authenticated
using (owner_id = auth.uid()::text);

alter table public.trees drop constraint if exists trees_coordinates_valid;
alter table public.trees add constraint trees_coordinates_valid check (
  (latitude is null and longitude is null)
  or (
    latitude is not null
    and longitude is not null
    and latitude between -90 and 90
    and longitude between -180 and 180
  )
);
