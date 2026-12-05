begin;

alter table public.messages add column if not exists withdrawn boolean not null default false;
alter table public.global_messages add column if not exists withdrawn boolean not null default false;
alter table public.global_messages drop constraint if exists global_messages_check;
alter table public.global_messages drop constraint if exists global_message_content_check;
alter table public.global_messages add constraint global_message_content_check check (
  (withdrawn and body is null and media_path is null)
  or (not withdrawn and (
    (kind='text' and body is not null and char_length(body) between 1 and 1000 and media_path is null)
    or (kind in ('photo','sticker') and body is null and media_path is not null)
  ))
);
revoke update on public.messages from authenticated;
grant update(read) on public.messages to authenticated;

drop policy if exists forbid_prewithdrawn_messages on public.messages;
create policy forbid_prewithdrawn_messages on public.messages as restrictive
  for insert to authenticated with check (not withdrawn);

create table if not exists public.hidden_chat_messages (
  user_id uuid references public.profiles on delete cascade,
  room text check(room in ('private','global')),
  message_id text,
  primary key(user_id,room,message_id)
);
alter table public.hidden_chat_messages enable row level security;
revoke all on public.hidden_chat_messages from public,anon,authenticated;
grant select on public.hidden_chat_messages to authenticated;
drop policy if exists own_hidden_messages on public.hidden_chat_messages;
create policy own_hidden_messages on public.hidden_chat_messages for select to authenticated using(user_id=auth.uid());

create or replace function public.manage_chat_message(p_room text,p_id text,p_unsend boolean)
returns void language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid();
declare sender uuid;
begin
  if uid is null or p_room not in ('private','global') or p_unsend is null then raise exception 'Permintaan pesan tidak valid.'; end if;
  if p_room='global' then
    if p_id !~ '^[0-9]{1,18}$' then raise exception 'ID pesan tidak valid.'; end if;
    select sender_id into sender from public.global_messages where id=p_id::bigint;
  else
    select from_id into sender from public.messages
    where id=p_id and (from_id=uid or to_id=uid or (group_id is not null and public.is_group_member(group_id)));
  end if;
  if sender is null or (p_unsend and sender<>uid) then raise exception 'Pesan tidak tersedia.'; end if;
  if not p_unsend then
    insert into public.hidden_chat_messages values(uid,p_room,p_id) on conflict do nothing;
  elsif p_room='global' then
    update public.global_messages set withdrawn=true,body=null,media_path=null where id=p_id::bigint;
    delete from public.global_saved_stickers where message_id=p_id::bigint;
  else
    update public.messages set withdrawn=true,text='',sticker_path=null where id=p_id;
  end if;
end $$;

create or replace function public.send_global_message(p_request uuid,p_kind text,p_body text default null,p_saved bigint default null)
returns public.global_messages language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
declare item public.global_messages%rowtype;
declare path text;
declare body_text text;
begin
  if uid is null or p_request is null or p_kind is null or p_kind not in ('text','photo','sticker') then
    raise exception 'Pesan Chat Global tidak valid.';
  end if;
  -- Serializes retry and fresh requests from the same sender.
  perform 1 from public.profiles where id=uid for no key update;
  if not found then raise exception 'Masuk kembali untuk membuka Chat Global.'; end if;
  select * into item from public.global_messages where sender_id=uid and request_id=p_request;
  if found then return item; end if;
  if p_kind='text' then
    body_text := btrim(coalesce(p_body,''));
    if char_length(body_text) not between 1 and 1000 then raise exception 'Tulis 1–1000 karakter.'; end if;
  elsif p_saved is not null then
    select m.media_path into path from public.global_saved_stickers s join public.global_messages m on m.id=s.message_id
      where s.owner_id=uid and s.message_id=p_saved and m.kind='sticker' and not m.withdrawn and p_kind='sticker';
    if not found then raise exception 'Stiker tidak ada di koleksi kamu.'; end if;
  else
    path := uid::text || '/' || p_request::text || '.webp';
    if not exists (select 1 from storage.objects where bucket_id='floid-global-media' and name=path) then
      raise exception 'Media belum selesai diunggah.';
    end if;
  end if;
  insert into public.global_messages(sender_id,request_id,kind,body,media_path)
    values(uid,p_request,p_kind,body_text,path) returning * into item;
  return item;
end $$;

create or replace function public.save_global_sticker(p_message bigint,p_keep boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null or p_keep is null then raise exception 'Masuk kembali untuk menyimpan stiker.'; end if;
  if p_keep then
    insert into public.global_saved_stickers(owner_id,message_id)
      select uid,m.id from public.global_messages m where m.id=p_message and m.kind='sticker' and not m.withdrawn
      on conflict do nothing;
    if not found and not exists (
      select 1 from public.global_saved_stickers where owner_id=uid and message_id=p_message
    ) then raise exception 'Stiker tidak ditemukan.'; end if;
  else
    delete from public.global_saved_stickers where owner_id=uid and message_id=p_message;
  end if;
end $$;

alter table public.posts add column if not exists video_path text;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('floid-post-videos','floid-post-videos',false,26214400,array['video/mp4','video/webm'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists post_video_upload on storage.objects;
create policy post_video_upload on storage.objects for insert to authenticated with check (
  bucket_id='floid-post-videos' and name ~ ('^'||auth.uid()::text||'/[0-9a-f-]{36}\.(mp4|webm)$')
);
drop policy if exists post_video_view on storage.objects;
create policy post_video_view on storage.objects for select to authenticated using (
  bucket_id='floid-post-videos' and (split_part(name,'/',1)=auth.uid()::text or exists (
    select 1 from public.posts p join public.profiles u on u.id=p.author_id where p.video_path=storage.objects.name
      and (not coalesce(u.is_private,false) or exists(select 1 from public.follows f where f.following_id=u.id and f.follower_id=auth.uid()))
  ))
);
drop policy if exists post_video_cleanup on storage.objects;
create policy post_video_cleanup on storage.objects for delete to authenticated using (
  bucket_id='floid-post-videos' and split_part(name,'/',1)=auth.uid()::text and not exists(select 1 from public.posts p where p.video_path=storage.objects.name)
);
drop policy if exists own_post_video on public.posts;
create policy own_post_video on public.posts as restrictive for insert to authenticated with check (
  video_path is null or (split_part(video_path,'/',1)=auth.uid()::text and exists(
    select 1 from storage.objects where bucket_id='floid-post-videos' and name=video_path
  ))
);

create table if not exists public.post_reposts (
  user_id uuid references public.profiles on delete cascade,
  post_id text references public.posts on delete cascade,
  created_at timestamptz not null default now(),
  primary key(user_id,post_id)
);
alter table public.post_reposts enable row level security;
revoke all on public.post_reposts from public,anon,authenticated;
grant select,insert,delete on public.post_reposts to authenticated;
drop policy if exists see_reposts on public.post_reposts;
create policy see_reposts on public.post_reposts for select to authenticated using (
  user_id=auth.uid() or exists(select 1 from public.profiles p where p.id=user_id and
    (not coalesce(p.is_private,false) or exists(select 1 from public.follows f where f.following_id=p.id and f.follower_id=auth.uid())))
);
drop policy if exists add_reposts on public.post_reposts;
create policy add_reposts on public.post_reposts for insert to authenticated with check (
  user_id=auth.uid() and exists(select 1 from public.posts p join public.profiles u on u.id=p.author_id where p.id=post_id
    and (u.id=auth.uid() or not coalesce(u.is_private,false) or exists(select 1 from public.follows f where f.following_id=u.id and f.follower_id=auth.uid())))
);
drop policy if exists delete_reposts on public.post_reposts;
create policy delete_reposts on public.post_reposts for delete to authenticated using(user_id=auth.uid());

create table if not exists public.gacha_highlights (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.profiles on delete cascade,
  item_id text not null references public.gacha_catalog,
  created_at timestamptz not null default now()
);
alter table public.gacha_highlights enable row level security;
revoke all on public.gacha_highlights from public,anon,authenticated;
grant select on public.gacha_highlights to authenticated;
drop policy if exists see_gacha_highlights on public.gacha_highlights;
create policy see_gacha_highlights on public.gacha_highlights for select to authenticated using(true);
create or replace function public.announce_legendary_drop() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.gacha_highlights(player_id,item_id)
  select new.owner_id,c.item_id from jsonb_array_elements(new.result->'rolls') roll
  join public.gacha_catalog c on c.item_id=roll->>'itemId'
  where c.kind='frame' and c.tier='legendary'
    and exists(select 1 from public.profiles p where p.id=new.owner_id and not coalesce(p.is_private,false));
  return new;
end $$;
drop trigger if exists announce_legendary_drop on public.gacha_purchases;
create trigger announce_legendary_drop after insert on public.gacha_purchases
  for each row execute function public.announce_legendary_drop();

create table if not exists public.daily_mission_claims (
  user_id uuid references public.profiles on delete cascade,
  quest_day date,
  mission text,
  primary key(user_id,quest_day,mission)
);
alter table public.daily_mission_claims enable row level security;
revoke all on public.daily_mission_claims from public,anon,authenticated;

create or replace function public.daily_missions() returns table(mission text,progress bigint,claimed boolean)
language sql stable security definer set search_path='' as $$
  with clock as (select (statement_timestamp() at time zone 'Asia/Jakarta')::date today),
  start_day as (select today,today::timestamp at time zone 'Asia/Jakarta' as since from clock),
  assortment as (
    select unnest(array['comment','post','repost','follow','wave','global','story','plane']) as task
  ), assigned as (
    select task from assortment,start_day
    order by md5(auth.uid()::text||today::text||task) limit 4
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
      when 'plane' then (select count(*) from public.social_planes where route[1]=auth.uid() and expires-interval '24 hours'>=since)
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
  update public.profiles set coin_balance=coin_balance+5 where id=uid returning coin_balance into balance;
  return balance;
end $$;

create or replace function public.can_join_floid_channel(p_topic text) returns boolean
language sql stable security definer set search_path='' as $$
  select case
    when auth.uid() is null then false
    when p_topic ~ '^flow-dm:[0-9a-f-]{36}:[0-9a-f-]{36}$'
      then auth.uid()::text in (split_part(p_topic,':',2),split_part(p_topic,':',3))
    when p_topic like 'flow-voice:%' then public.is_group_member(substr(p_topic,12))
    else false end
$$;
do $$ begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists floid_private_broadcast_read on realtime.messages';
    execute 'drop policy if exists floid_private_broadcast_send on realtime.messages';
    execute $policy$create policy floid_private_broadcast_read on realtime.messages for select to authenticated
      using (extension='broadcast' and public.can_join_floid_channel((select realtime.topic())))$policy$;
    execute $policy$create policy floid_private_broadcast_send on realtime.messages for insert to authenticated
      with check (extension='broadcast' and public.can_join_floid_channel((select realtime.topic())))$policy$;
    execute 'drop policy if exists floid_protect_broadcast_read on realtime.messages';
    execute 'drop policy if exists floid_protect_broadcast_send on realtime.messages';
    execute $policy$create policy floid_protect_broadcast_read on realtime.messages as restrictive for select to authenticated
      using (coalesce((select realtime.topic()),'') not like 'flow-%' or public.can_join_floid_channel((select realtime.topic())))$policy$;
    execute $policy$create policy floid_protect_broadcast_send on realtime.messages as restrictive for insert to authenticated
      with check (coalesce((select realtime.topic()),'') not like 'flow-%' or public.can_join_floid_channel((select realtime.topic())))$policy$;
  end if;
end $$;

alter table public.global_messages replica identity full;
do $$
declare tbl text;
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    foreach tbl in array array['post_reposts','gacha_highlights'] loop
      if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=tbl) then
        execute format('alter publication supabase_realtime add table public.%I',tbl);
      end if;
    end loop;
  end if;
end $$;
revoke all on function public.manage_chat_message(text,text,boolean),public.daily_missions(),public.claim_daily_mission(text),public.can_join_floid_channel(text) from public,anon;
grant execute on function public.manage_chat_message(text,text,boolean),public.daily_missions(),public.claim_daily_mission(text),public.can_join_floid_channel(text) to authenticated;
revoke all on function public.announce_legendary_drop() from public,anon,authenticated;

commit;
