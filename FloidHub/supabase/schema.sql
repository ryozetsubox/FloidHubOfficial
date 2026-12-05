-- =====================================================================
-- FloidHub — Supabase schema (jalankan sekali di SQL Editor)
-- Realtime: profil, follow, post, reaksi, komentar, chat, grup, notifikasi
-- =====================================================================
create extension if not exists pg_cron;

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  account_id text unique not null,
  username text unique not null,
  name text not null,
  bio text default '',
  avatar_url text default '',
  is_developer boolean default false,
  is_verified boolean default false,
  verified_at timestamptz,
  is_private boolean default false,
  is_online boolean default false,
  follower_boost int default 0,
  created_at timestamptz default now()
);
create table follows (
  follower_id uuid references profiles on delete cascade,
  following_id uuid references profiles on delete cascade,
  created_at timestamptz default now(),
  primary key (follower_id, following_id)
);
create table posts (
  id text primary key default gen_random_uuid()::text,
  author_id uuid not null references profiles on delete cascade,
  content text not null, tag text, image_url text,
  like_boost int default 0,
  created_at timestamptz default now()
);
create table post_reactions (
  post_id text references posts on delete cascade,
  user_id uuid references profiles on delete cascade,
  emoji text not null default '❤️',
  primary key (post_id, user_id)
);
create table comments (
  id text primary key default gen_random_uuid()::text,
  post_id text not null references posts on delete cascade,
  author_id uuid not null references profiles on delete cascade,
  parent_id text references comments on delete cascade,   -- reply komentar
  content text not null,                                  -- tag: @username
  created_at timestamptz default now()
);
create table comment_reactions (
  comment_id text references comments on delete cascade,
  user_id uuid references profiles on delete cascade,
  emoji text not null default '❤️',
  primary key (comment_id, user_id)
);
create table comment_reports (
  id uuid primary key default gen_random_uuid(),
  comment_id text references comments on delete cascade,
  reporter_id uuid references profiles on delete cascade,
  reason text, created_at timestamptz default now()
);
create table chat_groups (
  id text primary key default gen_random_uuid()::text,
  name text not null,
  owner_id uuid not null references profiles on delete cascade,
  created_at timestamptz default now()
);
create table group_members (
  group_id text references chat_groups on delete cascade,
  user_id uuid references profiles on delete cascade,
  primary key (group_id, user_id)
);
create table messages (
  id text primary key default gen_random_uuid()::text,
  from_id uuid not null references profiles on delete cascade,
  to_id uuid references profiles on delete cascade,        -- chat 1-1
  group_id text references chat_groups on delete cascade,  -- chat grup
  text text not null, read boolean default false,
  created_at timestamptz default now(),
  check ((to_id is null) <> (group_id is null))
);
create table notifications (
  id text primary key default gen_random_uuid()::text,
  to_id uuid not null references profiles on delete cascade,
  from_id uuid references profiles on delete cascade,
  type text, text text, post_id text, read boolean default false,
  created_at timestamptz default now()
);

-- Statistik publik (followers akun developer = real + boost 1654, tanpa membuka daftar)
create view profile_stats as
select p.id,
  (select count(*) from follows f where f.following_id = p.id) + p.follower_boost as followers_count,
  (select count(*) from follows f where f.follower_id = p.id) as following_count
from profiles p;

create function is_group_member(gid text) returns boolean language sql security definer stable
as $$ select exists(select 1 from group_members where group_id = gid and user_id = auth.uid())
       or exists(select 1 from chat_groups where id = gid and owner_id = auth.uid()) $$;

create function email_for_login(p_username text) returns text language sql security definer stable
as $$ select u.email from auth.users u join profiles p on p.id = u.id where lower(p.username) = lower(p_username) $$;
grant execute on function email_for_login(text) to anon, authenticated;

-- Profil otomatis dibuat saat akun daftar. ID acak #1000-#9999; developer = #1
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare aid text; dev boolean := lower(new.email) = 'ryogetsubo@gmail.com';
begin
  if dev then aid := '#1'; else
    loop aid := '#' || (1000 + floor(random() * 9000))::int;
      exit when not exists (select 1 from profiles where account_id = aid); end loop;
  end if;
  insert into profiles (id, account_id, username, name, bio, is_developer, is_verified, verified_at, follower_boost)
  values (new.id, aid, coalesce(new.raw_user_meta_data->>'username', split_part(new.email,'@',1)),
    coalesce(new.raw_user_meta_data->>'name','User'), 'Pengguna baru FloidHub.',
    dev, dev, case when dev then now() end, case when dev then 1654 else 0 end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- Like akun developer bertambah tiap menit
select cron.schedule('dev-like-boost', '* * * * *', $$
  update posts set like_boost = like_boost + 1 + floor(random()*3)::int
  where author_id in (select id from profiles where is_developer) $$);

-- ---------------------------- RLS ------------------------------------
do $$ declare t text; begin
  foreach t in array array['profiles','follows','posts','post_reactions','comments','comment_reactions',
    'comment_reports','chat_groups','group_members','messages','notifications'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
  foreach t in array array['profiles','posts','post_reactions','comments','comment_reactions'] loop
    execute format('create policy "read" on %I for select to authenticated using (true)', t);
  end loop;
end $$;
grant select on profile_stats to authenticated;

create policy "profil sendiri" on profiles for update to authenticated using (id = auth.uid());
-- daftar followers/following developer tidak bisa dilihat user lain
create policy "read" on follows for select to authenticated using (
  auth.uid() in (follower_id, following_id)
  or not exists (select 1 from profiles d where d.is_developer and d.id in (follower_id, following_id)));
create policy "read" on comment_reports for select to authenticated using (reporter_id = auth.uid());
create policy "read" on chat_groups for select to authenticated using (is_group_member(id));
create policy "read" on group_members for select to authenticated using (is_group_member(group_id));
create policy "owner tambah" on group_members for insert to authenticated
  with check (exists (select 1 from chat_groups g where g.id = group_id and g.owner_id = auth.uid()));
create policy "keluar/keluarkan" on group_members for delete to authenticated
  using (user_id = auth.uid() or exists (select 1 from chat_groups g where g.id = group_id and g.owner_id = auth.uid()));
create policy "read" on messages for select to authenticated
  using (from_id = auth.uid() or to_id = auth.uid() or (group_id is not null and is_group_member(group_id)));
create policy "kirim" on messages for insert to authenticated with check (from_id = auth.uid());
create policy "tandai baca" on messages for update to authenticated using (to_id = auth.uid());
create policy "read" on notifications for select to authenticated using (to_id = auth.uid());
create policy "kirim" on notifications for insert to authenticated with check (from_id = auth.uid());
create policy "tandai baca" on notifications for update to authenticated using (to_id = auth.uid());
create policy "ubah komentar" on comments for update to authenticated using (author_id = auth.uid());

do $$ declare r record; begin
  for r in select * from (values ('posts','author_id'),('post_reactions','user_id'),('comments','author_id'),
    ('comment_reactions','user_id'),('follows','follower_id'),('chat_groups','owner_id'),
    ('comment_reports','reporter_id')) v(t,c) loop
    execute format('create policy "tambah" on %I for insert to authenticated with check (%I = auth.uid())', r.t, r.c);
    if r.t <> 'comment_reports' then
      execute format('create policy "hapus" on %I for delete to authenticated using (%I = auth.uid())', r.t, r.c);
    end if;
  end loop;
end $$;

-- ---------------------------- REALTIME --------------------------------
alter publication supabase_realtime add table profiles, follows, posts, post_reactions, comments,
  comment_reactions, chat_groups, group_members, messages, notifications;
