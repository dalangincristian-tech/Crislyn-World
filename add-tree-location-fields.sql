alter table public.trees
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists planting_address text,
  add column if not exists location_description text,
  add column if not exists google_maps_url text,
  add column if not exists location_updated_at timestamptz;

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
