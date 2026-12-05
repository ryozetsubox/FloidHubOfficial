begin;

alter table public.plus_memberships add column if not exists equipped boolean not null default false;
alter table public.plus_orders add column if not exists reward_start timestamptz;
alter table public.plus_orders add column if not exists reward_end timestamptz;
update public.plus_orders o set reward_start=period.ends-interval '7 days',reward_end=period.ends
from (
  select o.id,m.expires_at-(row_number() over(partition by o.user_id order by o.reviewed_at desc nulls last,o.id)-1)*interval '7 days' ends
  from public.plus_orders o join public.plus_memberships m on m.user_id=o.user_id where o.status='approved'
) period where o.id=period.id and o.reward_start is null;
create table if not exists public.plus_daily_claims (
  order_id uuid not null references public.plus_orders on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  claim_day date not null,
  primary key(user_id,claim_day)
);
alter table public.plus_daily_claims enable row level security;
revoke all on public.plus_daily_claims from public,anon,authenticated;

create or replace function public.plus_review(p_order uuid,p_approve boolean) returns void
language plpgsql security definer set search_path='' as $$
declare buyer uuid; ends timestamptz;
begin
  if not public.plus_staff() or p_approve is null then raise exception 'Khusus Developer dan Executive.'; end if;
  update public.plus_orders set status=case when p_approve then 'approved' else 'rejected' end,
    reviewed_by=auth.uid(),reviewed_at=now() where id=p_order and status='pending' and user_id<>auth.uid()
    returning user_id into buyer;
  if not found then raise exception 'Pengajuan sudah diproses atau merupakan transaksi akun sendiri.'; end if;
  if p_approve then
    insert into public.plus_memberships(user_id,expires_at) values(buyer,now()+interval '7 days')
      on conflict(user_id) do update set expires_at=greatest(public.plus_memberships.expires_at,now())+interval '7 days'
      returning expires_at into ends;
    update public.plus_orders set reward_start=ends-interval '7 days',reward_end=ends where id=p_order;
    update public.profiles set coin_balance=coin_balance+1000 where id=buyer;
    insert into public.notifications(to_id,type,text)
      select id,'plus_verified','Pembayaran FloidHub+ sudah diverifikasi.' from public.profiles
      where (is_developer or is_executive) and id<>auth.uid() and id<>buyer;
  end if;
  insert into public.notifications(to_id,type,text) values(buyer,'plus_status',case when p_approve
    then 'FloidHub+ bertambah 7 hari. Bonus 1.000 koin sudah masuk.' else 'Pengajuan FloidHub+ belum dapat disetujui.' end);
end $$;

create or replace function public.plus_reward_order() returns uuid
language sql stable security definer set search_path='' as $$
  select o.id from public.plus_orders o
  where o.user_id=auth.uid() and o.status='approved' and o.reward_start<=now() and o.reward_end>now()
    and public.plus_active(auth.uid())
    and (select count(*) from public.plus_daily_claims c where c.order_id=o.id)<7
    and not exists(select 1 from public.plus_daily_claims c where c.user_id=auth.uid() and c.claim_day=(now() at time zone 'Asia/Jakarta')::date)
  order by o.reward_end limit 1
$$;
create or replace function public.plus_claim_daily() returns bigint
language plpgsql security definer set search_path='' as $$
declare reward uuid; balance bigint;
begin
  perform 1 from public.profiles where id=auth.uid() for update;
  reward:=public.plus_reward_order();
  if reward is null then raise exception 'Klaim harian belum tersedia atau sudah diambil.'; end if;
  insert into public.plus_daily_claims values(reward,auth.uid(),(now() at time zone 'Asia/Jakarta')::date);
  update public.profiles set coin_balance=coin_balance+100 where id=auth.uid() returning coin_balance into balance;
  return balance;
end $$;
create or replace function public.plus_set_equipped(p_equipped boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  update public.plus_memberships set equipped=p_equipped where user_id=auth.uid() and expires_at>now();
  if not found then raise exception 'FloidHub+ belum aktif.'; end if;
  update public.profiles set is_online=is_online where id=auth.uid();
end $$;

drop function public.plus_profiles();
create function public.plus_profiles() returns table(user_id uuid,expires_at timestamptz,equipped boolean)
language sql stable security definer set search_path='' as $$
  select m.user_id,m.expires_at,m.equipped from public.plus_memberships m
  where auth.uid() is not null and m.expires_at>now()
$$;

drop trigger if exists enforce_plus_presence on public.profiles;
update public.plus_memberships set stealth=false,audience='everyone',ambient='solid',anthem='off'
where stealth or audience<>'everyone' or ambient<>'solid' or anthem<>'off';
create or replace function public.plus_online(p_online boolean) returns void
language sql security definer set search_path='' as $$
  update public.profiles set is_online=p_online where id=auth.uid()
$$;
drop policy if exists plus_story_duration on public.stories;
create policy plus_story_duration on public.stories as restrictive for insert to authenticated with check(duration_seconds<=30);
drop policy if exists plus_hd_upload on storage.objects;
drop policy if exists plus_hd_post on public.posts;
create policy plus_hd_post on public.posts as restrictive for insert to authenticated with check(image_path is null);

create or replace function public.floid_leaderboard(p_kind text)
returns table(uid uuid,name text,username text,account_id text,avatar_url text,score bigint)
language sql stable security definer set search_path='' as $$
  with ranking as (
    select p.id,p.name,p.username,p.account_id,case when not p.is_private or p.id=auth.uid() or exists(
      select 1 from public.follows f where f.follower_id=auth.uid() and f.following_id=p.id) then p.avatar_url else '' end as avatar_url,
      case p_kind
        when 'premium' then greatest(0,ceil(extract(epoch from m.expires_at-now())/86400))::bigint
        when 'popular' then (select count(*) from public.follows f where f.following_id=p.id and f.follower_id<>p.id)
        when 'charisma' then (select count(*) from public.post_reactions r join public.posts post on post.id=r.post_id where post.author_id=p.id and r.user_id<>p.id)
      end as points
    from public.profiles p left join public.plus_memberships m on m.user_id=p.id
    where auth.uid() is not null and not coalesce(p.is_developer,false) and not coalesce(p.is_executive,false)
  )
  select id,ranking.name,ranking.username,ranking.account_id,ranking.avatar_url,points from ranking
  where points>0 order by points desc,id limit case when p_kind='premium' then 10 else 100 end
$$;

alter table public.profiles add column if not exists nickname_changes integer not null default 0;
create or replace function public.enforce_nickname_limit() returns trigger
language plpgsql security definer set search_path='' as $$
declare cap integer;
begin
  if new.name is distinct from old.name then
    cap:=case when public.plus_active(old.id) then 10 else 5 end;
    if old.nickname_changes>=cap then raise exception 'Batas perubahan nickname (% kali) sudah tercapai.',cap; end if;
    new.nickname_changes:=old.nickname_changes+1;
  else
    new.nickname_changes:=old.nickname_changes;
  end if;
  return new;
end $$;
drop trigger if exists nickname_limit on public.profiles;
create trigger nickname_limit before update of name,nickname_changes on public.profiles for each row execute function public.enforce_nickname_limit();

create or replace function public.delete_floid_comment(p_id text) returns void
language plpgsql security definer set search_path='' as $$
declare parent text;
begin
  select c.parent_id into parent from public.comments c join public.posts p on p.id=c.post_id
    where c.id=p_id and auth.uid() in(c.author_id,p.author_id) for update of c;
  if not found then raise exception 'Komentar tidak tersedia atau tidak dapat dihapus.'; end if;
  update public.comments set parent_id=parent where parent_id=p_id;
  delete from public.comments where id=p_id;
end $$;

alter table public.group_members add column if not exists coadmin boolean not null default false;
create unique index if not exists group_one_coadmin on public.group_members(group_id) where coadmin;
create or replace function public.group_capacity_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare owner_uid uuid; cap integer;
begin
  select owner_id into owner_uid from public.chat_groups where id=new.group_id for update;
  if exists(select 1 from public.group_members where group_id=new.group_id and user_id=new.user_id) then return new; end if;
  cap:=case when public.plus_active(owner_uid) then 100 else 10 end;
  if (select count(*) from public.group_members where group_id=new.group_id)+(case when exists(
      select 1 from public.group_members where group_id=new.group_id and user_id=owner_uid) or new.user_id=owner_uid then 0 else 1 end)>=cap
    then raise exception 'Kapasitas grup maksimal % anggota.',cap; end if;
  new.coadmin:=false;
  return new;
end $$;
drop trigger if exists group_capacity on public.group_members;
create trigger group_capacity before insert on public.group_members for each row execute function public.group_capacity_guard();
revoke insert,update,delete on public.group_members from public,anon,authenticated;
drop policy if exists "keluar/keluarkan" on public.group_members;

create or replace function public.group_manage(p_group text,p_user uuid,p_action text,p_note text default null) returns void
language plpgsql security definer set search_path='' as $$
declare owner_uid uuid; actor uuid:=auth.uid(); target_admin boolean;
begin
  select owner_id into owner_uid from public.chat_groups where id=p_group for update;
  if not found or actor is null or actor=p_user or owner_uid=p_user or
    (owner_uid<>actor and not exists(select 1 from public.group_members where group_id=p_group and user_id=actor and coadmin))
    then raise exception 'Aksi ini hanya untuk admin yang berwenang.'; end if;
  select coadmin into target_admin from public.group_members where group_id=p_group and user_id=p_user;
  if not found or (target_admin and owner_uid<>actor) then raise exception 'Anggota ini tidak dapat dikelola.'; end if;
  if p_action='kick' then
    delete from public.group_members where group_id=p_group and user_id=p_user;
    insert into public.notifications(to_id,from_id,type,text) values(p_user,actor,'group_removed','Anda dikeluarkan dari grup.');
  elsif p_action='warn' and char_length(trim(p_note)) between 3 and 300 then
    insert into public.notifications(to_id,from_id,type,text,group_id) values(p_user,actor,'group_warning','Peringatan admin: '||trim(p_note),p_group);
  elsif p_action in ('promote','demote') and owner_uid=actor then
    if p_action='promote' then update public.group_members set coadmin=false where group_id=p_group and coadmin; end if;
    update public.group_members set coadmin=(p_action='promote') where group_id=p_group and user_id=p_user;
  else raise exception 'Aksi grup tidak valid.';
  end if;
end $$;

create or replace function public.add_group_members(p_group text, p_members uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare group_name text;
begin
  select name into group_name from public.chat_groups where id = p_group and (owner_id = auth.uid() or exists(select 1 from public.group_members where group_id=p_group and user_id=auth.uid() and coadmin)) for update;
  if not found then raise exception 'Hanya admin grup yang bisa menambah anggota.'; end if;
  if coalesce(cardinality(p_members), 0) > 30 then raise exception 'Maksimal 30 undangan sekaligus.'; end if;
  with added as (
    insert into public.group_members(group_id, user_id)
    select distinct p_group, member from unnest(p_members) as ids(member)
    where member is not null and not exists(select 1 from public.group_members where group_id=p_group and user_id=member)
    on conflict do nothing returning user_id
  )
  insert into public.notifications(to_id, from_id, type, text, group_id)
  select user_id, auth.uid(), 'group_invite', 'menambahkan Anda ke grup ' || group_name || '.', p_group from added;
end $$;

create or replace function public.create_chat_group(p_name text, p_members uuid[]) returns text
language plpgsql security definer set search_path = '' as $$
declare gid text := gen_random_uuid()::text;
begin
  if auth.uid() is null or p_name is null or char_length(trim(p_name)) not between 2 and 50 then
    raise exception 'Nama grup harus 2–50 karakter.';
  end if;
  insert into public.chat_groups(id, name, owner_id) values (gid, trim(p_name), auth.uid());
  insert into public.group_members(group_id, user_id) values (gid, auth.uid());
  perform public.add_group_members(gid, p_members);
  return gid;
end $$;

create or replace function public.plus_panel() returns jsonb
language sql stable security definer set search_path='' as $$
select jsonb_build_object(
 'expires',(select expires_at from public.plus_memberships where user_id=auth.uid()),
 'activeCount',(select count(*) from public.plus_memberships where expires_at>now()),
 'dailyReady',public.plus_reward_order() is not null,
 'pending',(select exists(select 1 from public.plus_orders where user_id=auth.uid() and status='pending')),
 'queue',case when public.plus_staff() then coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'reference',o.reference,'name',p.username,'own',o.user_id=auth.uid(),'date',o.created_at) order by o.created_at)
   from public.plus_orders o join public.profiles p on p.id=o.user_id where o.status='pending'),'[]'::jsonb) else '[]'::jsonb end
) where auth.uid() is not null
$$;
create or replace function public.edit_own_post(p_id text, p_content text, p_tag text, p_image text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_content is null or char_length(p_content) > 500 or char_length(p_tag) > 50
    or (p_image is not null and length(p_image) > 3000000)
    or (trim(p_content) = '' and coalesce(p_image,'') = '' and not exists (select 1 from public.posts where id=p_id and (video_path is not null or image_path is not null))) then
    raise exception 'Isi postingan tidak valid.';
  end if;
  update public.posts set content = p_content, tag = nullif(p_tag,''), image_url = nullif(p_image,''), edited_at = now()
    where id = p_id and author_id = auth.uid() and (created_at > now() - interval '168 hours');
  if not found then raise exception 'Postingan hanya dapat diedit pemiliknya dalam 7 hari.'; end if;
end $$;


create or replace function public.daily_missions() returns table(mission text,progress bigint,claimed boolean)
language sql stable security definer set search_path='' as $$
  with clock as (select (statement_timestamp() at time zone 'Asia/Jakarta')::date today),
  start_day as (select today,today::timestamp at time zone 'Asia/Jakarta' as since from clock),
  assortment as (
    select unnest(array['comment','post','repost','follow','wave','global','story','video','dm','group','photo','sticker']) as task
  ), assigned as (
    select task from assortment,start_day
    order by md5(auth.uid()::text||today::text||task) limit case when public.plus_active(auth.uid()) then 9 else 4 end
  ), daily as (
    select 'like'::text task union all select task from assigned
  )
  select d.task,
    case d.task
      when 'like' then (select count(*) from public.like_credits where reactor_id=auth.uid() and earned_at>=since)
      when 'comment' then (select count(*) from public.comments c join public.posts p on p.id=c.post_id where c.author_id=auth.uid() and p.author_id<>auth.uid() and c.created_at>=since)
      when 'post' then (select count(*) from public.posts where author_id=auth.uid() and created_at>=since)
      when 'repost' then (select count(*) from public.post_reposts r join public.posts p on p.id=r.post_id where r.user_id=auth.uid() and p.author_id<>auth.uid() and r.created_at>=since)
      when 'follow' then (select count(*) from public.follows where follower_id=auth.uid() and following_id<>auth.uid() and created_at>=since)
      when 'wave' then (select count(*) from public.social_waves where actor=auth.uid() and waved>=since)
      when 'global' then (select count(*) from public.global_messages where sender_id=auth.uid() and not withdrawn and created_at>=since)
      when 'story' then (select count(*) from public.stories where author_id=auth.uid() and created_at>=since)
      when 'video' then (select count(*) from public.posts where author_id=auth.uid() and video_path is not null and created_at>=since)
      when 'dm' then (select count(*) from public.messages where from_id=auth.uid() and to_id<>auth.uid() and created_at>=since)
      when 'group' then (select count(*) from public.messages where from_id=auth.uid() and group_id is not null and created_at>=since)
      when 'photo' then (select count(*) from public.messages where from_id=auth.uid() and photo_attachment and created_at>=since)
      when 'sticker' then (select count(*) from public.messages where from_id=auth.uid() and sticker_path is not null and not photo_attachment and created_at>=since)
    end,
    exists(select 1 from public.daily_mission_claims where user_id=auth.uid() and quest_day=today and mission=d.task)
    or (d.task='like' and exists(select 1 from public.daily_quest_claims where user_id=auth.uid() and quest_day=today))
  from daily d,start_day where auth.uid() is not null
$$;

create or replace function public.claim_daily_mission(p_mission text) returns bigint
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
declare today date:=(statement_timestamp() at time zone 'Asia/Jakarta')::date;
declare balance bigint;
begin
  perform 1 from public.profiles where id=uid for update;
  if not found or not exists(select 1 from public.daily_missions() m where m.mission=p_mission and m.progress>=1 and not m.claimed) then
    raise exception 'Quest belum selesai atau hadiah sudah diklaim.';
  end if;
  insert into public.daily_mission_claims values(uid,today,p_mission);
  if p_mission='like' then insert into public.daily_quest_claims values(uid,today) on conflict do nothing; end if;
  update public.profiles set coin_balance=coin_balance+case when public.plus_active(uid) then 10 else 5 end where id=uid returning coin_balance into balance;
  return balance;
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
      where uid<>me and discoverable and public.plus_discoverable(uid) and seen > now()-interval '65 seconds' order by seen desc limit 100) active), '[]'::jsonb),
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


create or replace function public.claim_daily_quest() returns bigint
language sql security definer set search_path='' as $$
  select public.claim_daily_mission('like')
$$;

revoke execute on function public.plus_settings(text,text,boolean,text),public.queue_plus_post(text,text,text,timestamptz,text),public.social_fly(uuid,text,boolean) from public,anon,authenticated;
revoke all on function public.plus_reward_order(),public.plus_claim_daily(),public.plus_set_equipped(boolean),public.plus_profiles(),public.floid_leaderboard(text),public.enforce_nickname_limit(),public.delete_floid_comment(text),public.group_capacity_guard(),public.group_manage(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.plus_claim_daily(),public.plus_set_equipped(boolean),public.plus_profiles(),public.floid_leaderboard(text),public.delete_floid_comment(text),public.group_manage(text,uuid,text,text) to authenticated;
commit;
