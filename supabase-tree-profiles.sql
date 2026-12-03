-- Add editable tree profile fields without replacing existing tree records.
-- Run in the Supabase SQL Editor before using the expanded tree editor.

begin;

alter table public.trees
  add column if not exists cover_image text,
  add column if not exists tree_image_position text not null default '50% 50%',
  add column if not exists cover_image_position text not null default '50% 50%',
  add column if not exists tree_category text,
  add column if not exists tree_classification text,
  add column if not exists botanical_characteristics text,
  add column if not exists leaf_characteristics text,
  add column if not exists growth_requirements text,
  add column if not exists origin_status text,
  add column if not exists planting_description text,
  add column if not exists ecological_importance text,
  add column if not exists community_benefits text,
  add column if not exists biodiversity text,
  add column if not exists sustainability text,
  add column if not exists sdg_alignment text;

commit;
