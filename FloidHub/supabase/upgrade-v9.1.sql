begin;

insert into public.gacha_catalog(item_id, kind, in_pool, tier) values
  ('glacial-shatter', 'frame', true, 'epic'),
  ('blood-ravens', 'frame', true, 'epic'),
  ('prismatic-weave', 'frame', true, 'epic'),
  ('azure-thunderstar', 'frame', true, 'epic')
on conflict (item_id) do nothing;

commit;
