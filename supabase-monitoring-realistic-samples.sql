-- Add simulated weather metadata and safely revise/seed the founding-tree demo observations.
-- Weather scenarios are illustrative and must not be presented as historical weather.
-- Run in the Supabase SQL Editor after the monitoring history fields are available.

begin;

alter table public.monitoring_logs
  add column if not exists weather_event text not null default 'not_recorded',
  add column if not exists weather_is_simulated boolean not null default false;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'monitoring_logs_weather_event_values'
      and conrelid = 'public.monitoring_logs'::regclass
  ) then
    alter table public.monitoring_logs
      add constraint monitoring_logs_weather_event_values
      check (weather_event in ('not_recorded', 'normal', 'light_rain', 'heavy_rain', 'strong_wind', 'recovery_after_rain'));
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from public.trees
    where tree_number = 'Tree 01'
      and lower(common_name) = 'calamansi'
      and planted_by is not null
  ) then
    raise exception 'Tree 01 Calamansi and its contributor must exist before seeding demo monitoring records.';
  end if;
  if not exists (
    select 1 from public.trees
    where tree_number = 'Tree 02'
      and lower(common_name) = 'mahogany'
      and planted_by is not null
  ) then
    raise exception 'Tree 02 Mahogany and its contributor must exist before seeding demo monitoring records.';
  end if;
end;
$$;

create temporary table monitoring_demo_seed (
  tree_number text not null,
  common_name text not null,
  observation_date date not null,
  leaf_count integer not null,
  overall_condition text not null,
  weather_event text not null,
  legacy_observations text not null,
  observations text not null,
  primary key (tree_number, observation_date)
) on commit drop;

insert into monitoring_demo_seed (
  tree_number, common_name, observation_date, leaf_count,
  overall_condition, weather_event, legacy_observations, observations
) values
  ('Tree 01', 'Calamansi', date '2026-09-20', 24, 'Good', 'normal',
   'Initial recorded foliage with 24 leaves.',
   'Baseline leaf count.'),
  ('Tree 01', 'Calamansi', date '2026-10-04', 30, 'Very Good', 'light_rain',
   'Slight increase in leaf development.',
   'Leaf count increased from previous check.'),
  ('Tree 01', 'Calamansi', date '2026-10-18', 22, 'Fair', 'heavy_rain',
   'New leaves are developing.',
   'Leaf count decreased from previous check.'),
  ('Tree 01', 'Calamansi', date '2026-11-01', 35, 'Good', 'recovery_after_rain',
   'Continued increase in foliage.',
   'Leaf count increased from previous check.'),
  ('Tree 01', 'Calamansi', date '2026-11-15', 27, 'Fair', 'strong_wind',
   'Fuller foliage and healthy-looking leaves.',
   'Leaf count decreased from previous check.'),
  ('Tree 01', 'Calamansi', date '2026-11-28', 32, 'Very Good', 'recovery_after_rain',
   'Continued increase in recorded leaf count, reaching 42 leaves.',
   'Leaf count increased from previous check.'),
  ('Tree 02', 'Mahogany', date '2026-09-20', 6, 'Good', 'normal',
   'Initial planting baseline with 6 leaves.',
   'Baseline leaf count.'),
  ('Tree 02', 'Mahogany', date '2026-10-04', 9, 'Very Good', 'light_rain',
   'Early development of additional leaves.',
   'Leaf count increased from previous check.'),
  ('Tree 02', 'Mahogany', date '2026-10-18', 7, 'Fair', 'heavy_rain',
   'Gradual increase in foliage.',
   'Leaf count decreased from previous check.'),
  ('Tree 02', 'Mahogany', date '2026-11-01', 7, 'Good', 'recovery_after_rain',
   'Continued leaf development.',
   'Leaf count remained unchanged from previous check.'),
  ('Tree 02', 'Mahogany', date '2026-11-15', 10, 'Very Good', 'strong_wind',
   'Increased foliage compared with the previous inspection.',
   'Leaf count increased from previous check.'),
  ('Tree 02', 'Mahogany', date '2026-11-28', 8, 'Good', 'normal',
   'Recorded 16 leaves, showing gradual foliage development.',
   'Leaf count decreased from previous check.');

-- Update only the original seeded sample notes; leave any edited or verified observations untouched.
update public.monitoring_logs as logs
set leaf_count = seed.leaf_count,
    overall_condition = seed.overall_condition,
    weather_event = seed.weather_event,
    weather_is_simulated = true,
    observations = seed.observations,
    is_estimated = true
from monitoring_demo_seed as seed
join public.trees as trees
  on trees.tree_number = seed.tree_number
 and lower(trees.common_name) = lower(seed.common_name)
where logs.tree_id = trees.id
  and logs.observation_date = seed.observation_date
  and logs.is_estimated
  and logs.observations = seed.legacy_observations;

-- Add only dates with no observation at all, preserving any existing real or edited record.
insert into public.monitoring_logs (
  tree_id, recorded_by, observation_date, leaf_count,
  overall_condition, observations, is_estimated,
  weather_event, weather_is_simulated
)
select
  trees.id, trees.planted_by, seed.observation_date, seed.leaf_count,
  seed.overall_condition, seed.observations, true,
  seed.weather_event, true
from monitoring_demo_seed as seed
join public.trees as trees
  on trees.tree_number = seed.tree_number
 and lower(trees.common_name) = lower(seed.common_name)
where trees.planted_by is not null
  and not exists (
    select 1
    from public.monitoring_logs as existing
    where existing.tree_id = trees.id
      and existing.observation_date = seed.observation_date
  );

commit;
