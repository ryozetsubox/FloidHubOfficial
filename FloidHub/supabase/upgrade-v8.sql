begin;

create table if not exists public.social_presence (
  uid uuid primary key references public.profiles on delete cascade,
  seen timestamptz,
  discoverable boolean not null default true,
  radar boolean not null default false,
  footprints boolean not null default false
);

create index if not exists social_presence_seen on public.social_presence(seen desc) where discoverable;

create table if not exists public.social_visits (
  visitor uuid references public.profiles on delete cascade,
  target uuid references public.profiles on delete cascade,
  visited timestamptz not null,
  signed boolean not null,
  primary key(visitor,target)
);
create index if not exists social_visits_target on public.social_visits(target,visited desc);

create table if not exists public.social_radar (
  actor uuid references public.profiles on delete cascade,
  target uuid references public.profiles on delete cascade,
  kind text not null check (kind in ('visit','erased')),
  expires timestamptz not null,
  primary key(actor,target)
);

create table if not exists public.social_planes (
  id uuid primary key default gen_random_uuid(),
  body text not null check (char_length(body) between 1 and 180),
  route uuid[] not null,
  target uuid not null references public.profiles on delete cascade,
  expires timestamptz not null default now() + interval '24 hours',
  closed boolean not null default false
);
create index if not exists social_planes_target on public.social_planes(target,expires);

create index if not exists social_planes_origin on public.social_planes ((route[1]),expires);

create table if not exists public.social_waves (
  actor uuid references public.profiles on delete cascade,
  target uuid references public.profiles on delete cascade,
  waved timestamptz not null,
  primary key(actor,target)
);

do $$
declare relation text;
begin
  foreach relation in array array['social_presence','social_visits','social_radar','social_planes','social_waves'] loop
    execute format('alter table public.%I enable row level security', relation);
    execute format('revoke all on public.%I from public, anon, authenticated', relation);
  end loop;
end $$;

-- Radar rows contain only short-lived events addressed to the current user.
grant select on public.social_radar to authenticated;
drop policy if exists radar_recipient on public.social_radar;
create policy radar_recipient on public.social_radar for select to authenticated
  using (target = auth.uid() and expires > now());
do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') and not exists (
    select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='social_radar'
  ) then alter publication supabase_realtime add table public.social_radar; end if;
end $$;

create or replace function public.social_state(p_heartbeat boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Silakan masuk kembali.'; end if;
  if p_heartbeat then
    insert into public.social_presence(uid,seen) values (me,now())
    on conflict(uid) do update set seen=excluded.seen;
  end if;
  return jsonb_build_object(
    'prefs', (select jsonb_build_object('discoverable',discoverable,'radar',radar,'footprints',footprints)
              from public.social_presence where uid=me),
    'online', coalesce((select jsonb_agg(uid) from (select uid from public.social_presence
      where uid<>me and discoverable and seen > now()-interval '65 seconds' order by seen desc limit 100) active), '[]'::jsonb),
    'planes', coalesce((select jsonb_agg(jsonb_build_object('id',id,'body',body,
      'sender',route[cardinality(route)-1],'hops',cardinality(route)-1) order by expires desc)
      from (select * from public.social_planes where target=me and not closed and expires>now()
        order by expires desc limit 20) inbox), '[]'::jsonb),
    'visits', (select count(*) from public.social_visits where target=me and visited>now()-interval '1 day'),
    'visitors', coalesce((select jsonb_agg(v.visitor order by v.visited desc) from (
      select visitor, visited from public.social_visits
      where target=me and visited>now()-interval '1 day' and (signed or (
        exists (select 1 from public.follows where follower_id=me and following_id=visitor)
        and exists (select 1 from public.follows where follower_id=visitor and following_id=me)
      )) order by visited desc limit 20) v), '[]'::jsonb),
    'radar', coalesce((select jsonb_agg(jsonb_build_object('actor',actor,'kind',kind,'expires',expires))
      from public.social_radar where target=me and expires>now()), '[]'::jsonb)
  );
end $$;

create or replace function public.social_preferences(p_discoverable boolean,p_radar boolean,p_footprints boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Silakan masuk kembali.'; end if;
  insert into public.social_presence(uid,discoverable,radar,footprints)
  values(me,p_discoverable,p_radar,p_footprints) on conflict(uid) do update
  set discoverable=excluded.discoverable,radar=excluded.radar,footprints=excluded.footprints;
  if not p_radar then delete from public.social_radar where actor=me; end if;
  if not p_footprints then delete from public.social_visits where visitor=me and not signed; end if;
end $$;

create or replace function public.social_signal(p_target uuid,p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
declare pref public.social_presence%rowtype;
begin
  if me is null or p_target is null or p_target=me or p_kind not in ('visit','erased','signed') then return; end if;
  if not exists (select 1 from public.profiles where id=p_target) then return; end if;
  select * into pref from public.social_presence where uid=me for update;
  if p_kind='signed' or (p_kind='visit' and pref.footprints) then
    insert into public.social_visits values(me,p_target,now(),p_kind='signed')
    on conflict(visitor,target) do update set visited=excluded.visited,
      signed=excluded.signed or (public.social_visits.signed and public.social_visits.visited>now()-interval '1 day');
  end if;
  if pref.radar and p_kind in ('visit','erased') and exists (
    select 1 from public.messages where group_id is null and
      ((from_id=me and to_id=p_target) or (from_id=p_target and to_id=me))
  ) then
    insert into public.social_radar values(me,p_target,p_kind,now()+interval '20 seconds')
    on conflict(actor,target) do update set kind=excluded.kind,expires=excluded.expires;
  end if;
end $$;

create or replace function public.social_wave(p_target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_target=me or not exists (select 1 from public.social_presence
    where uid=p_target and discoverable and seen>now()-interval '65 seconds') then
    raise exception 'Pengguna ini sedang tidak tersedia.';
  end if;
  perform 1 from public.profiles where id=me for update;
  if (select count(*) from public.social_waves where actor=me and waved>now()-interval '1 hour') >= 15 then
    raise exception 'Batas 15 sapaan per jam tercapai.';
  end if;
  insert into public.social_waves values(me,p_target,now())
  on conflict(actor,target) do update set waved=excluded.waved
    where public.social_waves.waved < now()-interval '1 day';
  if not found then raise exception 'Kamu sudah menyapa pengguna ini dalam 24 jam terakhir.'; end if;
  insert into public.notifications(to_id,from_id,type,text) values(p_target,me,'wave','menyapamu 👋');
end $$;

create or replace function public.social_fly(p_plane uuid, p_body text, p_close boolean default false) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
declare flight public.social_planes%rowtype;
declare next_uid uuid;
begin
  if me is null then raise exception 'Silakan masuk kembali.'; end if;
  if p_plane is not null then
    select * into flight from public.social_planes where id=p_plane and target=me and not closed
      and expires>now() for update;
    if not found then raise exception 'Pesawat ini sudah tidak tersedia.'; end if;
    if p_close then
      update public.social_planes set closed=true where id=flight.id;
      return flight.id;
    end if;
  else
    perform 1 from public.profiles where id=me for update;
    if exists (select 1 from public.social_planes where route[1]=me and expires>now()+interval '23 hours 59 minutes') then
      raise exception 'Tunggu satu menit sebelum menerbangkan pesan baru.';
    end if;
    flight.route := array[me];
    flight.body := btrim(coalesce(p_body,''));
    if char_length(flight.body) not between 1 and 180 then
      raise exception 'Tulis pesan berisi 1 sampai 180 karakter.';
    end if;
  end if;
  select uid into next_uid from public.social_presence
    where discoverable and seen>now()-interval '65 seconds' and not(uid=any(flight.route))
    order by random() limit 1;
  if next_uid is null then raise exception 'Belum ada penerima aktif lain. Coba lagi sebentar.'; end if;
  if p_plane is null then
    insert into public.social_planes(body,route,target) values(flight.body,flight.route||next_uid,next_uid)
    returning id into flight.id;
  else
    update public.social_planes set route=flight.route||next_uid,target=next_uid where id=flight.id;
  end if;
  insert into public.notifications(to_id,type,text) values(next_uid,'paper_plane','Sebuah pesawat kertas mendarat.');
  return flight.id;
end $$;

revoke all on function public.social_state(boolean), public.social_preferences(boolean,boolean,boolean),
  public.social_signal(uuid,text), public.social_wave(uuid), public.social_fly(uuid,text,boolean) from public, anon;
grant execute on function public.social_state(boolean), public.social_preferences(boolean,boolean,boolean),
  public.social_signal(uuid,text), public.social_wave(uuid), public.social_fly(uuid,text,boolean) to authenticated;

commit;
