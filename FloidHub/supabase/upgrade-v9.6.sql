begin;
create table if not exists public.plus_memberships (
  user_id uuid primary key references public.profiles on delete cascade,
  expires_at timestamptz not null,
  ambient text not null default 'solid' check(ambient in ('solid','gold','aurora','stardust')),
  anthem text not null default 'off' check(anthem in ('off','lullaby','nocturne','dawn')),
  stealth boolean not null default false,
  audience text not null default 'everyone' check(audience in ('everyone','mutual','nobody')),
  online boolean not null default false
);
create table if not exists public.plus_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  reference text not null unique check (char_length(reference) between 6 and 100),
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles on delete set null,
  reviewed_at timestamptz
);
create unique index if not exists one_pending_plus_order on public.plus_orders(user_id) where status='pending';
create table if not exists public.plus_test_awards (
  user_id uuid primary key references public.profiles on delete cascade
);
create table if not exists public.room_pets (
  room text primary key,
  species text not null check(species in ('cat','dog','dragon')),
  accessory text not null default 'none' check(accessory in ('none','ribbon','crown','scarf')),
  xp integer not null default 0 check(xp>=0),
  fed_at timestamptz
);
create table if not exists public.plus_schedule (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles on delete cascade,
  content text not null,
  tag text,
  image_url text,
  publish_at timestamptz not null
);
do $$ declare t text; begin
  foreach t in array array['plus_memberships','plus_orders','plus_test_awards','room_pets','plus_schedule'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
  end loop;
end $$;

with grant_once as (
  insert into public.plus_test_awards(user_id)
  select id from public.profiles where account_id='#2' and is_executive on conflict do nothing returning user_id
)
update public.profiles set coin_balance=coin_balance+1000 where id in (select user_id from grant_once);

create or replace function public.plus_active(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
select exists(select 1 from public.plus_memberships where user_id=p_user and expires_at>now())
$$;
create or replace function public.plus_staff() returns boolean
language sql stable security definer set search_path='' as $$
select exists(select 1 from public.profiles where id=auth.uid() and (is_developer or is_executive))
$$;
create or replace function public.plus_checkout(p_ref text) returns uuid
language plpgsql security definer set search_path='' as $$
declare order_id uuid;
begin
  if auth.uid() is null or p_ref is null or char_length(btrim(p_ref)) not between 6 and 100 then raise exception 'Masukkan referensi transaksi yang valid.'; end if;
  insert into public.plus_orders(user_id,reference) values(auth.uid(),upper(btrim(p_ref))) returning id into order_id;
  insert into public.notifications(to_id,type,text)
    select id,'plus_order','Permintaan FloidHub+ menunggu pemeriksaan mutasi DANA.' from public.profiles where is_developer or is_executive;
  return order_id;
exception when unique_violation then raise exception 'Referensi sudah terdaftar atau ada pengajuan yang masih diperiksa.';
end $$;
create or replace function public.plus_review(p_order uuid,p_approve boolean) returns void
language plpgsql security definer set search_path='' as $$
declare buyer uuid;
begin
  if not public.plus_staff() or p_approve is null then raise exception 'Khusus Developer dan Executive.'; end if;
  update public.plus_orders set status=case when p_approve then 'approved' else 'rejected' end,
    reviewed_by=auth.uid(),reviewed_at=now() where id=p_order and status='pending' and user_id<>auth.uid()
    returning user_id into buyer;
  if not found then raise exception 'Pengajuan sudah diproses atau merupakan transaksi akun sendiri.'; end if;
  if p_approve then
    insert into public.plus_memberships(user_id,expires_at) values(buyer,now()+interval '7 days')
      on conflict(user_id) do update set expires_at=greatest(public.plus_memberships.expires_at,now())+interval '7 days';
    insert into public.notifications(to_id,type,text)
      select id,'plus_verified','Pembayaran FloidHub+ sudah diverifikasi dan paket telah diaktifkan.' from public.profiles
      where (is_developer or is_executive) and id<>auth.uid() and id<>buyer;
  end if;
  update public.profiles set is_online=is_online where id=buyer;
  insert into public.notifications(to_id,type,text) values(buyer,'plus_status',case when p_approve
    then 'FloidHub+ aktif selama 7 hari tambahan.' else 'Pengajuan FloidHub+ belum dapat disetujui.' end);
end $$;
create or replace function public.plus_panel() returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'expires',(select expires_at from public.plus_memberships where user_id=auth.uid()),
 'settings',(select jsonb_build_object('ambient',ambient,'anthem',anthem,'stealth',stealth,'audience',audience) from public.plus_memberships where user_id=auth.uid()),
 'activeCount',(select count(*) from public.plus_memberships where expires_at>now()),
 'pending',(select exists(select 1 from public.plus_orders where user_id=auth.uid() and status='pending')),
 'scheduled',coalesce((select jsonb_agg(jsonb_build_object('id',id,'when',publish_at,'content',left(content,72)) order by publish_at) from public.plus_schedule where author_id=auth.uid()),'[]'::jsonb),
 'queue',case when public.plus_staff() then coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'reference',o.reference,'name',p.username,'own',o.user_id=auth.uid(),'date',o.created_at) order by o.created_at)
   from public.plus_orders o join public.profiles p on p.id=o.user_id where o.status='pending'),'[]'::jsonb) else '[]'::jsonb end
) where auth.uid() is not null
$$;
create or replace function public.plus_profiles() returns table(user_id uuid,expires_at timestamptz,ambient text,anthem text,online boolean,stealth boolean,audience text)
language sql stable security definer set search_path='' as $$
select m.user_id,m.expires_at,m.ambient,m.anthem,m.online and not m.stealth and (m.audience='everyone' or m.user_id=auth.uid() or (
  m.audience='mutual' and exists(select 1 from public.follows where follower_id=auth.uid() and following_id=m.user_id)
  and exists(select 1 from public.follows where follower_id=m.user_id and following_id=auth.uid())
)),m.stealth and m.user_id=auth.uid(),case when m.user_id=auth.uid() then m.audience else null end
from public.plus_memberships m where auth.uid() is not null and m.expires_at>now()
$$;
create or replace function public.plus_settings(p_ambient text,p_anthem text,p_stealth boolean,p_audience text) returns void
language plpgsql security definer set search_path='' as $$
begin
  update public.plus_memberships set ambient=p_ambient,anthem=p_anthem,stealth=p_stealth,audience=p_audience
  where user_id=auth.uid() and expires_at>now();
  if not found then raise exception 'FloidHub+ belum aktif.'; end if;
  if p_stealth or p_audience<>'everyone' then
    update public.profiles set is_online=false where id=auth.uid();
    update public.social_presence set seen=null where uid=auth.uid();
  else
    update public.profiles set is_online=(select online from public.plus_memberships where user_id=auth.uid()) where id=auth.uid();
  end if;
end $$;
create or replace function public.plus_online(p_online boolean) returns void
language plpgsql security definer set search_path='' as $$
declare is_public boolean:=true;
begin
  update public.plus_memberships set online=p_online where user_id=auth.uid() and expires_at>now()
    returning not stealth and audience='everyone' into is_public;
  update public.profiles set is_online=p_online and coalesce(is_public,true) where id=auth.uid();
end $$;
create or replace function public.plus_guard_presence() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.is_online and exists(select 1 from public.plus_memberships where user_id=new.id and expires_at>now() and (stealth or audience<>'everyone')) then
    new.is_online:=false;
  end if;
  return new;
end $$;
drop trigger if exists enforce_plus_presence on public.profiles;
create trigger enforce_plus_presence before update of is_online on public.profiles for each row execute function public.plus_guard_presence();
revoke all on function public.plus_guard_presence() from public,anon,authenticated;

create or replace function public.plus_discoverable(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
select not exists(select 1 from public.plus_memberships where user_id=p_user and expires_at>now() and (stealth or audience<>'everyone'))
$$;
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
      where uid<>me and discoverable and public.plus_discoverable(uid) and seen > now()-interval '65 seconds' order by seen desc limit 100) active), '[]'::jsonb),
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


create or replace function public.social_wave(p_target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null or p_target=me or not exists (select 1 from public.social_presence
    where uid=p_target and discoverable and public.plus_discoverable(uid) and seen>now()-interval '65 seconds') then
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
    where discoverable and public.plus_discoverable(uid) and seen>now()-interval '65 seconds' and not(uid=any(flight.route))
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


drop policy if exists plus_story_duration on public.stories;
create policy plus_story_duration on public.stories as restrictive for insert to authenticated
  with check (duration_seconds<=30 or public.plus_active(auth.uid()));

create or replace function public.edit_own_post(p_id text, p_content text, p_tag text, p_image text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_content is null or char_length(p_content) > 500 or char_length(p_tag) > 50
    or (p_image is not null and length(p_image) > 3000000)
    or (trim(p_content) = '' and coalesce(p_image,'') = '' and not exists (select 1 from public.posts where id=p_id and (video_path is not null or image_path is not null))) then
    raise exception 'Isi postingan tidak valid.';
  end if;
  update public.posts set content = p_content, tag = nullif(p_tag,''), image_url = nullif(p_image,''), edited_at = now()
    where id = p_id and author_id = auth.uid() and (created_at > now() - interval '168 hours' or public.plus_active(auth.uid()));
  if not found then raise exception 'Postingan hanya dapat diedit pemiliknya dalam 7 hari.'; end if;
end $$;

alter table public.posts add column if not exists image_path text;
alter table public.plus_schedule add column if not exists image_path text;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('floid-plus-photos','floid-plus-photos',false,12582912,array['image/jpeg'])
on conflict(id) do nothing;
drop policy if exists plus_hd_upload on storage.objects;
create policy plus_hd_upload on storage.objects for insert to authenticated with check (
  bucket_id='floid-plus-photos' and split_part(name,'/',1)=auth.uid()::text and public.plus_active(auth.uid())
);
drop policy if exists plus_hd_read on storage.objects;
create policy plus_hd_read on storage.objects for select to authenticated using (
  bucket_id='floid-plus-photos' and (split_part(name,'/',1)=auth.uid()::text or exists(
    select 1 from public.posts p join public.profiles u on u.id=p.author_id where p.image_path=storage.objects.name
    and (not coalesce(u.is_private,false) or exists(select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=u.id))
  ))
);
drop policy if exists plus_hd_remove on storage.objects;
create policy plus_hd_remove on storage.objects for delete to authenticated using (
  bucket_id='floid-plus-photos' and split_part(name,'/',1)=auth.uid()::text
  and not exists(select 1 from public.posts p where p.image_path=storage.objects.name)
);
drop policy if exists plus_hd_post on public.posts;
create policy plus_hd_post on public.posts as restrictive for insert to authenticated with check (
  image_path is null or (public.plus_active(auth.uid()) and split_part(image_path,'/',1)=auth.uid()::text
    and exists(select 1 from storage.objects where bucket_id='floid-plus-photos' and name=image_path))
);

create or replace function public.queue_plus_post(p_content text,p_tag text,p_image text,p_at timestamptz,p_hd text default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  if not public.plus_active(auth.uid()) then raise exception 'FloidHub+ belum aktif.'; end if;
  if p_at is null or p_at<=now() or p_at>now()+interval '30 days' or p_content is null
    or length(p_content)>500 or length(p_tag)>50 or length(p_image)>3000000
    or (btrim(p_content)='' and coalesce(p_image,'')='' and p_hd is null) then raise exception 'Isi atau jadwal tidak valid.'; end if;
  if p_hd is not null and (split_part(p_hd,'/',1)<>auth.uid()::text or not exists(
    select 1 from storage.objects where bucket_id='floid-plus-photos' and name=p_hd
  )) then raise exception 'Lampiran Ultra-HD tidak valid.'; end if;
  insert into public.plus_schedule(author_id,content,tag,image_url,publish_at,image_path)
  values(auth.uid(),p_content,p_tag,p_image,p_at,p_hd) returning id into result;
  return result;
end $$;
create or replace function public.cancel_plus_post(p_id uuid) returns void
language sql security definer set search_path='' as $$
delete from public.plus_schedule where id=p_id and author_id=auth.uid()
$$;
create or replace function public.publish_plus_queue() returns void
language sql security definer set search_path='' as $$
  with due as (delete from public.plus_schedule where id in (
    select id from public.plus_schedule where publish_at<=now() order by publish_at limit 100 for update skip locked
  ) returning *)
  insert into public.posts(author_id,content,tag,image_url,image_path) select author_id,content,tag,image_url,image_path from due
$$;
select cron.schedule('floidhub-plus-feed','* * * * *',$job$select public.publish_plus_queue();$job$);

create or replace function public.can_join_floid_channel(p_topic text) returns boolean
language sql stable security definer set search_path='' as $$
  select case
    when auth.uid() is null then false
    when regexp_replace(p_topic,'^play:','') ~ '^flow-dm:[0-9a-f-]{36}:[0-9a-f-]{36}$'
      then auth.uid()::text in (split_part(regexp_replace(p_topic,'^play:',''),':',2),split_part(regexp_replace(p_topic,'^play:',''),':',3))
    when regexp_replace(p_topic,'^play:','') like 'flow-voice:%' then public.is_group_member(substr(regexp_replace(p_topic,'^play:',''),12))
    else false end
$$;
do $$ begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists floid_protect_play_read on realtime.messages';
    execute 'drop policy if exists floid_protect_play_send on realtime.messages';
    execute $p$create policy floid_protect_play_read on realtime.messages as restrictive for select to authenticated
      using (coalesce((select realtime.topic()),'') not like 'play:%' or public.can_join_floid_channel((select realtime.topic())))$p$;
    execute $p$create policy floid_protect_play_send on realtime.messages as restrictive for insert to authenticated
      with check (coalesce((select realtime.topic()),'') not like 'play:%' or public.can_join_floid_channel((select realtime.topic())))$p$;
  end if;
end $$;

create or replace function public.pet_room_access(p_room text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and case
    when p_room like 'flow-voice:%' then public.is_group_member(substr(p_room,12))
    when p_room ~ '^flow-dm:[0-9a-f-]{36}:[0-9a-f-]{36}$' and split_part(p_room,':',2)<split_part(p_room,':',3) then
      public.can_join_floid_channel(p_room)
      and exists(select 1 from public.follows where follower_id::text=split_part(p_room,':',2) and following_id::text=split_part(p_room,':',3))
      and exists(select 1 from public.follows where follower_id::text=split_part(p_room,':',3) and following_id::text=split_part(p_room,':',2))
    else false end
$$;
create or replace function public.pet_action(p_room text,p_action text,p_value text default null) returns public.room_pets
language plpgsql security definer set search_path='' as $$
declare result public.room_pets;
declare price integer;
begin
  if not public.pet_room_access(p_room) then raise exception 'Pet tersedia untuk mutual atau anggota grup.'; end if;
  if p_action='buy' then
    price:=case p_value when 'cat' then 50 when 'dog' then 100 when 'dragon' then 1000 end;
    if price is null then raise exception 'Pilih pet yang valid.'; end if;
    insert into public.room_pets(room,species) values(p_room,p_value) on conflict do nothing;
    if not found then raise exception 'Ruang ini sudah memiliki peliharaan.'; end if;
    update public.profiles set coin_balance=coin_balance-price where id=auth.uid() and coin_balance>=price;
    if not found then raise exception 'Koin tidak cukup.'; end if;
  elsif p_action='feed' then
    update public.room_pets set fed_at=now(),xp=xp+8 where room=p_room and (fed_at is null or fed_at<now()-interval '1 hour');
    if not found then raise exception 'Pet masih kenyang. Tunggu satu jam sejak terakhir diberi makan.'; end if;
  elsif p_action='accessory' then
    update public.room_pets set accessory=p_value where room=p_room;
  elsif p_action<>'view' or p_action is null then raise exception 'Aksi pet tidak dikenal.';
  end if;
  select * into result from public.room_pets where room=p_room;
  return result;
end $$;
alter table public.messages add column if not exists photo_attachment boolean not null default false;
alter table public.messages drop constraint if exists valid_photo_attachment;
alter table public.messages add constraint valid_photo_attachment
  check(not photo_attachment or sticker_path is not null or withdrawn);
create or replace function public.pet_message_xp() returns trigger
language plpgsql security definer set search_path='' as $$
declare topic text;
begin
  if new.group_id is not null then topic:='flow-voice:'||new.group_id;
  elsif new.to_id is not null then topic:='flow-dm:'||least(new.from_id::text,new.to_id::text)||':'||greatest(new.from_id::text,new.to_id::text);
  end if;
  update public.room_pets set xp=xp+case when new.photo_attachment then 5 when new.sticker_path is null then 1 else 3 end where room=topic;
  return new;
end $$;
drop trigger if exists grow_room_pet on public.messages;
create trigger grow_room_pet after insert on public.messages for each row execute function public.pet_message_xp();

revoke all on function public.plus_active(uuid),public.plus_staff(),public.plus_checkout(text),public.plus_review(uuid,boolean),public.plus_panel(),public.plus_profiles(),public.plus_settings(text,text,boolean,text),public.plus_online(boolean),public.plus_discoverable(uuid),public.queue_plus_post(text,text,text,timestamptz,text),public.cancel_plus_post(uuid),public.publish_plus_queue(),public.pet_room_access(text),public.pet_action(text,text,text),public.pet_message_xp() from public,anon,authenticated;
grant execute on function public.plus_active(uuid),public.plus_checkout(text),public.plus_review(uuid,boolean),public.plus_panel(),public.plus_profiles(),public.plus_settings(text,text,boolean,text),public.plus_online(boolean),public.queue_plus_post(text,text,text,timestamptz,text),public.cancel_plus_post(uuid),public.pet_action(text,text,text) to authenticated;
commit;
