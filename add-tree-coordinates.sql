alter table public.trees
  add column if not exists latitude double precision,
  add column if not exists longitude double precision;

alter table public.trees drop constraint if exists trees_coordinates_valid;
alter table public.trees add constraint trees_coordinates_valid check (
  (latitude is null and longitude is null)
  or (latitude between -90 and 90 and longitude between -180 and 180)
);
