-- Add historical tree monitoring fields and idempotent founding-tree sample records.
-- Run in the Supabase SQL Editor. Sample observations remain marked as estimated.

begin;

alter table public.monitoring_logs
  add column if not exists leaf_count integer,
  add column if not exists is_estimated boolean not null default false;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'monitoring_logs_leaf_count_nonnegative'
      and conrelid = 'public.monitoring_logs'::regclass
  ) then
    alter table public.monitoring_logs
      add constraint monitoring_logs_leaf_count_nonnegative
      check (leaf_count is null or leaf_count >= 0);
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'monitoring_logs_health_status_values'
      and conrelid = 'public.monitoring_logs'::regclass
  ) then
    alter table public.monitoring_logs
      add constraint monitoring_logs_health_status_values
      check (overall_condition is null or overall_condition in ('Excellent', 'Very Good', 'Good', 'Fair', 'Poor'))
      not valid;
  end if;
end;
$$;

create index if not exists monitoring_logs_tree_observation_date_idx
  on public.monitoring_logs (tree_id, observation_date);

alter table public.monitoring_logs enable row level security;
drop policy if exists "Members insert their monitoring logs" on public.monitoring_logs;
drop policy if exists "Members update their monitoring logs" on public.monitoring_logs;
drop policy if exists "Members delete their monitoring logs" on public.monitoring_logs;
drop policy if exists "Admins manage monitoring logs" on public.monitoring_logs;
create policy "Admins manage monitoring logs" on public.monitoring_logs
for all to authenticated
using (public.is_admin())
with check (public.is_admin());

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

do $$
declare
  calamansi_tree_id uuid;
  calamansi_contributor_id uuid;
  mahogany_tree_id uuid;
  mahogany_contributor_id uuid;
begin
  select id, planted_by
  into calamansi_tree_id, calamansi_contributor_id
  from public.trees
  where tree_number = 'Tree 01'
    and lower(common_name) = 'calamansi'
  limit 1;

  select id, planted_by
  into mahogany_tree_id, mahogany_contributor_id
  from public.trees
  where tree_number = 'Tree 02'
    and lower(common_name) = 'mahogany'
  limit 1;

  if calamansi_tree_id is null or calamansi_contributor_id is null then
    raise exception 'Tree 01 Calamansi and its contributor profile must exist before seeding monitoring history.';
  end if;
  if mahogany_tree_id is null or mahogany_contributor_id is null then
    raise exception 'Tree 02 Mahogany and its contributor profile must exist before seeding monitoring history.';
  end if;

  update public.profiles
  set full_name = 'Evangelista Cristian D.',
      updated_at = now()
  where id = calamansi_contributor_id;

  update public.trees
  set common_name = 'Calamansi',
      scientific_name = 'Citrus × microcarpa',
      updated_at = now()
  where id = calamansi_tree_id;

  update public.trees
  set common_name = 'Mahogany',
      scientific_name = 'Swietenia macrophylla',
      updated_at = now()
  where id = mahogany_tree_id;

  insert into public.monitoring_logs (
    tree_id, recorded_by, observation_date, leaf_count,
    overall_condition, observations, is_estimated
  )
  select
    calamansi_tree_id, calamansi_contributor_id, history.observation_date, history.leaf_count,
    history.health_status, history.observations, true
  from (values
    (date '2026-09-20', 24, 'Good', 'Initial recorded foliage with 24 leaves.'),
    (date '2026-10-04', 27, 'Good', 'Slight increase in leaf development.'),
    (date '2026-10-18', 31, 'Very Good', 'New leaves are developing.'),
    (date '2026-11-01', 35, 'Very Good', 'Continued increase in foliage.'),
    (date '2026-11-15', 38, 'Excellent', 'Fuller foliage and healthy-looking leaves.'),
    (date '2026-11-28', 42, 'Excellent', 'Continued increase in recorded leaf count, reaching 42 leaves.')
  ) as history(observation_date, leaf_count, health_status, observations)
  where not exists (
    select 1
    from public.monitoring_logs existing
    where existing.tree_id = calamansi_tree_id
      and existing.observation_date = history.observation_date
  );

  insert into public.monitoring_logs (
    tree_id, recorded_by, observation_date, leaf_count,
    overall_condition, observations, is_estimated
  )
  select
    mahogany_tree_id, mahogany_contributor_id, history.observation_date, history.leaf_count,
    history.health_status, history.observations, true
  from (values
    (date '2026-09-20', 6, 'Good', 'Initial planting baseline with 6 leaves.'),
    (date '2026-10-04', 8, 'Good', 'Early development of additional leaves.'),
    (date '2026-10-18', 10, 'Good', 'Gradual increase in foliage.'),
    (date '2026-11-01', 12, 'Very Good', 'Continued leaf development.'),
    (date '2026-11-15', 14, 'Very Good', 'Increased foliage compared with the previous inspection.'),
    (date '2026-11-28', 16, 'Excellent', 'Recorded 16 leaves, showing gradual foliage development.')
  ) as history(observation_date, leaf_count, health_status, observations)
  where not exists (
    select 1
    from public.monitoring_logs existing
    where existing.tree_id = mahogany_tree_id
      and existing.observation_date = history.observation_date
  );
end;
$$;

commit;

select
  trees.tree_number,
  trees.common_name,
  count(logs.id) as total_records,
  count(logs.id) filter (where logs.is_estimated) as estimated_records,
  min(logs.observation_date) as first_inspection,
  max(logs.observation_date) as latest_inspection,
  (array_agg(logs.leaf_count order by logs.observation_date asc)
    filter (where logs.leaf_count is not null))[1] as initial_leaf_count,
  (array_agg(logs.leaf_count order by logs.observation_date desc)
    filter (where logs.leaf_count is not null))[1] as latest_leaf_count
from public.trees
left join public.monitoring_logs logs on logs.tree_id = trees.id
where trees.tree_number in ('Tree 01', 'Tree 02')
group by trees.id, trees.tree_number, trees.common_name
order by trees.tree_number;
