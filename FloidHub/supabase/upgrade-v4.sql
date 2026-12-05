-- Jalankan setelah schema.sql (atau langsung pada database FloidHub v3).
begin;

alter table public.profiles add column if not exists is_executive boolean not null default false;
revoke update on public.profiles from public, anon, authenticated;
grant update (name, username, bio, avatar_url, is_private, is_online) on public.profiles to authenticated;

-- Hanya operator database yang dapat menetapkan akun khusus ini.
create or replace function public.assign_executive(p_email text) returns uuid
language plpgsql set search_path = '' as $$
declare target uuid;
begin
  select u.id into target
  from auth.users u join public.profiles p on p.id = u.id
  where lower(u.email) = lower(trim(p_email)) and u.email_confirmed_at is not null and not p.is_developer;
  if target is null then raise exception 'Akun Executive harus sudah terdaftar dan emailnya terkonfirmasi.'; end if;
  perform pg_advisory_xact_lock(20482702);
  if exists (select 1 from public.profiles where account_id = '#2' and id <> target) then
    raise exception 'ID #2 sudah dipakai. Periksa akun Executive yang sekarang.';
  end if;
  update public.profiles set account_id = '#2', is_executive = true, is_verified = true,
    verified_at = case when is_executive then coalesce(verified_at, now()) else now() end
  where id = target;
  return target;
end $$;
revoke all on function public.assign_executive(text) from public, anon, authenticated;

create or replace function public.is_group_member(gid text) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (select 1 from public.group_members where group_id = gid and user_id = auth.uid())
      or exists (select 1 from public.chat_groups where id = gid and owner_id = auth.uid())
$$;
revoke all on function public.is_group_member(text) from public, anon;
grant execute on function public.is_group_member(text) to authenticated;

drop policy if exists "read" on public.messages;
create policy "read" on public.messages for select to authenticated using (
  (group_id is null and auth.uid() in (from_id, to_id)) or public.is_group_member(group_id));
drop policy if exists "kirim" on public.messages;
create policy "kirim" on public.messages for insert to authenticated with check (
  from_id = auth.uid() and (group_id is null or public.is_group_member(group_id)));
revoke update on public.messages from public, anon, authenticated;
grant update (read) on public.messages to authenticated;
alter table public.notifications add column if not exists group_id text references public.chat_groups on delete cascade;

create or replace function public.add_group_members(p_group text, p_members uuid[]) returns void
language plpgsql set search_path = '' as $$
declare group_name text;
begin
  select name into group_name from public.chat_groups where id = p_group and owner_id = auth.uid();
  if not found then raise exception 'Hanya pemilik grup yang bisa menambah anggota.'; end if;
  if coalesce(cardinality(p_members), 0) > 30 then raise exception 'Maksimal 30 undangan sekaligus.'; end if;
  with added as (
    insert into public.group_members(group_id, user_id)
    select p_group, member from unnest(p_members) as ids(member)
    where member <> auth.uid()
    on conflict do nothing returning user_id
  )
  insert into public.notifications(to_id, from_id, type, text, group_id)
  select user_id, auth.uid(), 'group_invite', 'menambahkan Anda ke grup ' || group_name || '.', p_group from added;
end $$;

create or replace function public.create_chat_group(p_name text, p_members uuid[]) returns text
language plpgsql set search_path = '' as $$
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
revoke all on function public.add_group_members(text, uuid[]), public.create_chat_group(text, uuid[]) from public, anon;
grant execute on function public.add_group_members(text, uuid[]), public.create_chat_group(text, uuid[]) to authenticated;

-- Satu kuota untuk post dan komentar, berdasarkan tanggal Indonesia Barat.
alter table public.comment_reports add column if not exists post_id text references public.posts on delete set null;
alter table public.comment_reports add column if not exists target_ref text;
alter table public.comment_reports add column if not exists report_day date;
create unique index if not exists content_report_one_per_day
  on public.comment_reports(reporter_id, report_day) where report_day is not null;
drop policy if exists "tambah" on public.comment_reports;
revoke insert on public.comment_reports from public, anon, authenticated;
-- Simpan riwayat kuota jika moderator/pemilik menghapus konten setelah dilaporkan.
alter table public.comment_reports drop constraint if exists comment_reports_comment_id_fkey;
alter table public.comment_reports add constraint comment_reports_comment_id_fkey
  foreign key (comment_id) references public.comments on delete set null;
create index if not exists comment_reports_daily_lookup on public.comment_reports(reporter_id, created_at);

create or replace function public.submit_content_report(p_post text, p_comment text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
declare current_day timestamp := date_trunc('day', timezone('Asia/Jakarta', now()));
begin
  if uid is null or p_reason is null or char_length(trim(p_reason)) not between 1 and 500
    or (p_post is null) = (p_comment is null) then
    raise exception 'Laporan tidak valid.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 3397));
  if exists (
    select 1 from public.comment_reports where reporter_id = uid
      and created_at >= (current_day at time zone 'Asia/Jakarta')
      and created_at < ((current_day + interval '1 day') at time zone 'Asia/Jakarta')
  ) then
    raise exception 'Batas laporan hari ini tercapai. Coba lagi besok.' using errcode = 'P0001';
  end if;
  insert into public.comment_reports(post_id, comment_id, reporter_id, reason, target_ref, report_day)
  values (p_post, p_comment, uid, trim(p_reason), coalesce(p_post, p_comment), current_day::date)
  on conflict (reporter_id, report_day) where report_day is not null do nothing;
  if not found then
    raise exception 'Batas laporan hari ini tercapai. Coba lagi besok.' using errcode = 'P0001';
  end if;
end $$;
revoke all on function public.submit_content_report(text, text, text) from public, anon;
grant execute on function public.submit_content_report(text, text, text) to authenticated;

alter table public.posts add column if not exists mentions jsonb not null default '{}'::jsonb;
alter table public.comments add column if not exists mentions jsonb not null default '{}'::jsonb;
create index if not exists comments_post_parent on public.comments(post_id, parent_id);
create index if not exists group_messages_created on public.messages(group_id, created_at desc) where group_id is not null;

create or replace function public.capture_mentions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.content is not distinct from old.content then
    new.mentions := old.mentions;
  else
    select coalesce(jsonb_object_agg(lower(p.username), p.id), '{}'::jsonb) into new.mentions
    from public.profiles p
    where p.id <> new.author_id
      and exists (
        select 1 from regexp_matches(new.content, '(^|[^a-zA-Z0-9_.@])@([a-zA-Z0-9_.]+)', 'g') m
        where lower(p.username) = lower(m[2]) or (
          lower(p.username) = rtrim(lower(m[2]), '.')
          and not exists (select 1 from public.profiles exact_match where lower(exact_match.username) = lower(m[2]))
        )
      )
      and exists (select 1 from public.follows where follower_id = new.author_id and following_id = p.id)
      and exists (select 1 from public.follows where follower_id = p.id and following_id = new.author_id);
  end if;
  return new;
end $$;

create or replace function public.notify_content_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
declare pid text;
declare recipient uuid;
declare parent_post text;
begin
  if tg_table_name = 'comments' then
    pid := new.post_id;
    if new.parent_id is null then
      select author_id into recipient from public.posts where id = pid;
    else
      select post_id, author_id into parent_post, recipient from public.comments where id = new.parent_id;
      if parent_post is distinct from pid then raise exception 'Balasan harus ada di postingan yang sama.'; end if;
    end if;
    if recipient <> new.author_id then
      insert into public.notifications(to_id, from_id, type, text, post_id)
      values (recipient, new.author_id, case when new.parent_id is null then 'comment' else 'comment_reply' end,
        case when new.parent_id is null then 'mengomentari postingan Anda.' else 'membalas komentar Anda.' end, pid);
    end if;
  else
    pid := new.id;
  end if;
  insert into public.notifications(to_id, from_id, type, text, post_id)
  select distinct value::uuid, new.author_id, 'tag', 'menandai Anda.', pid
  from jsonb_each_text(new.mentions)
  where value::uuid is distinct from recipient;
  return new;
end $$;

revoke update on public.comments from public, anon, authenticated;
grant update(content) on public.comments to authenticated;
drop trigger if exists capture_mentions on public.posts;
create trigger capture_mentions before insert or update on public.posts for each row execute function public.capture_mentions();
drop trigger if exists capture_mentions on public.comments;
create trigger capture_mentions before insert or update on public.comments for each row execute function public.capture_mentions();
drop trigger if exists notify_content_activity on public.posts;
create trigger notify_content_activity after insert on public.posts for each row execute function public.notify_content_activity();
drop trigger if exists notify_content_activity on public.comments;
create trigger notify_content_activity after insert on public.comments for each row execute function public.notify_content_activity();
drop policy if exists "ubah reaksi sendiri" on public.post_reactions;
create policy "ubah reaksi sendiri" on public.post_reactions for update to authenticated using (user_id = auth.uid());

-- Story disajikan dari bucket privat. Feed hanya mengambil metadata.
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles on delete cascade,
  media_path text not null unique,
  kind text not null check (kind in ('photo', 'video')),
  duration_seconds int not null,
  caption text not null default '' check (char_length(caption) <= 160),
  created_at timestamptz not null default now(),
  expires_at timestamptz generated always as (((created_at at time zone 'UTC') + interval '24 hours') at time zone 'UTC') stored,
  check ((kind = 'photo' and duration_seconds = 6) or (kind = 'video' and duration_seconds between 20 and 60))
);
create index if not exists stories_author_expiry on public.stories(author_id, expires_at);
create index if not exists stories_expires on public.stories(expires_at);
create table if not exists public.story_views (
  story_id uuid references public.stories on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  primary key (story_id, user_id)
);
create table if not exists public.story_reactions (
  story_id uuid references public.stories on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  emoji text not null check (emoji in ('❤️', '🔥', '😂', '😍', '👏', '😮')),
  primary key (story_id, user_id)
);

alter table public.stories enable row level security;
alter table public.story_views enable row level security;
alter table public.story_reactions enable row level security;
revoke all on public.stories, public.story_views, public.story_reactions from public, anon, authenticated;
grant select, delete on public.stories to authenticated;
grant insert (id, author_id, media_path, kind, duration_seconds, caption) on public.stories to authenticated;
grant select, insert on public.story_views to authenticated;
grant select on public.story_reactions to authenticated;

drop policy if exists "story visibility" on public.stories;
create policy "story visibility" on public.stories for select to authenticated using (
  author_id = auth.uid() or (
    expires_at > now() and (
      exists (select 1 from public.profiles p where p.id = author_id and not coalesce(p.is_private, false))
      or exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.following_id = author_id)
    )
  )
);
create or replace function public.owns_story_file(p_path text, p_kind text) returns boolean
language sql security definer stable set search_path = '' as $$
  select split_part(p_path, '/', 1) = auth.uid()::text and exists (
    select 1 from storage.objects where bucket_id = 'floid-stories' and name = p_path
    and (case when p_kind = 'photo' then metadata->>'mimetype' = 'image/jpeg'
      else metadata->>'mimetype' in ('video/mp4', 'video/webm') end)
  )
$$;
revoke all on function public.owns_story_file(text, text) from public, anon;
grant execute on function public.owns_story_file(text, text) to authenticated;
drop policy if exists "publish story" on public.stories;
create policy "publish story" on public.stories for insert to authenticated with check (
  author_id = auth.uid() and created_at = now() and public.owns_story_file(media_path, kind)
);
drop policy if exists "delete own story" on public.stories;
create policy "delete own story" on public.stories for delete to authenticated using (author_id = auth.uid());
drop policy if exists "read story views" on public.story_views;
create policy "read story views" on public.story_views for select to authenticated using (
  user_id = auth.uid() or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid()));
drop policy if exists "mark viewed" on public.story_views;
create policy "mark viewed" on public.story_views for insert to authenticated with check (
  user_id = auth.uid() and exists (select 1 from public.stories s where s.id = story_id and s.expires_at > now() and s.author_id <> auth.uid()));
drop policy if exists "read own story reactions" on public.story_reactions;
create policy "read own story reactions" on public.story_reactions for select to authenticated using (user_id = auth.uid());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('floid-stories', 'floid-stories', false, 12582912, array['image/jpeg','video/mp4','video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "upload story file" on storage.objects;
create policy "upload story file" on storage.objects for insert to authenticated with check (
  bucket_id = 'floid-stories' and split_part(name, '/', 1) = auth.uid()::text);
drop policy if exists "read story file" on storage.objects;
create policy "read story file" on storage.objects for select to authenticated using (
  bucket_id = 'floid-stories' and (
    split_part(name, '/', 1) = auth.uid()::text
    or exists (select 1 from public.stories s where s.media_path = name and s.expires_at > now())
  ));
drop policy if exists "delete own story file" on storage.objects;
create policy "delete own story file" on storage.objects for delete to authenticated using (
  bucket_id = 'floid-stories' and split_part(name, '/', 1) = auth.uid()::text);

create or replace function public.send_story_feedback(p_story uuid, p_text text, p_emoji text) returns void
language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
declare story_caption text;
declare uid uuid := auth.uid();
begin
  if uid is null or (p_text is null) = (p_emoji is null)
    or (p_text is not null and char_length(trim(p_text)) not between 1 and 300) then
    raise exception 'Balasan Story tidak valid.';
  end if;
  select s.author_id, left(s.caption, 70) into owner_id, story_caption from public.stories s
  join public.profiles p on p.id = s.author_id
  where s.id = p_story and s.expires_at > now() and s.author_id <> uid
    and (not coalesce(p.is_private, false) or exists (
      select 1 from public.follows f where f.follower_id = uid and f.following_id = s.author_id
    ));
  if not found then raise exception 'Story sudah berakhir atau tidak tersedia.'; end if;
  if p_emoji is not null then
    insert into public.story_reactions(story_id, user_id, emoji) values (p_story, uid, p_emoji)
    on conflict (story_id, user_id) do update set emoji = excluded.emoji
    where story_reactions.emoji <> excluded.emoji;
    if not found then return; end if;
  end if;
  insert into public.messages(from_id, to_id, text) values (uid, owner_id,
    (case when p_emoji is null then 'Membalas Story' else 'Reaksi Story' end)
    || (case when story_caption = '' then '' else ' «' || story_caption || '»' end)
    || chr(10) || coalesce(trim(p_text), p_emoji));
end $$;
revoke all on function public.send_story_feedback(uuid, text, text) from public, anon;
grant execute on function public.send_story_feedback(uuid, text, text) to authenticated;

do $$ begin
  if not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'stories'
  ) then
    alter publication supabase_realtime add table public.stories;
  end if;
end $$;

commit;
