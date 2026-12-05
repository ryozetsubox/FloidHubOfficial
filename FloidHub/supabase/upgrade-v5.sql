begin;
alter table public.profiles add column if not exists username_changes integer not null default 0;
alter table public.profiles add column if not exists coin_balance bigint not null default 0;
alter table public.profiles add column if not exists likes_redeemed bigint not null default 0;

create or replace function public.count_username_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if lower(new.username) is distinct from lower(old.username) then
    new.username_changes := old.username_changes + 1;
  end if;
  return new;
end $$;
drop trigger if exists count_username_change on public.profiles;
create trigger count_username_change before update of username on public.profiles
for each row execute function public.count_username_change();

-- A reaction is credited once per sender per post, even after an unlike.
create table if not exists public.like_credits (
  post_id text not null,
  reactor_id uuid not null,
  owner_id uuid not null references public.profiles on delete cascade,
  primary key(post_id, reactor_id)
);
alter table public.like_credits enable row level security;
revoke all on public.like_credits from public, anon, authenticated;
create index if not exists like_credits_owner on public.like_credits(owner_id);
lock table public.post_reactions in share row exclusive mode;
insert into public.like_credits(post_id, reactor_id, owner_id)
select r.post_id, r.user_id, p.author_id from public.post_reactions r
join public.posts p on p.id = r.post_id where r.user_id <> p.author_id
on conflict do nothing;
create or replace function public.credit_post_like() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.like_credits(post_id, reactor_id, owner_id)
  select new.post_id, new.user_id, author_id from public.posts
  where id = new.post_id and author_id <> new.user_id on conflict do nothing;
  return new;
end $$;
drop trigger if exists credit_post_like on public.post_reactions;
create trigger credit_post_like after insert on public.post_reactions
for each row execute function public.credit_post_like();

create or replace view public.profile_stats as
select p.id,
  (select count(*) from public.follows f where f.following_id = p.id) + p.follower_boost as followers_count,
  (select count(*) from public.follows f where f.follower_id = p.id) as following_count,
  (select count(*) from public.post_reactions r join public.posts post on post.id = r.post_id
    where post.author_id = p.id and r.user_id <> p.id) as received_likes,
  case when p.id = auth.uid() then
    (select count(*) from public.like_credits c where c.owner_id = p.id) - p.likes_redeemed
  end as redeemable_likes
from public.profiles p;

create or replace function public.redeem_like_coins() returns bigint
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
declare spent bigint;
declare coins bigint;
declare balance bigint;
begin
  select likes_redeemed into spent from public.profiles where id = uid for update;
  if not found then raise exception 'Masuk kembali untuk menukar like.'; end if;
  select (count(*) - spent) / 10 into coins from public.like_credits where owner_id = uid;
  if coins < 1 then raise exception 'Butuh minimal 10 like untuk ditukar.'; end if;
  update public.profiles set likes_redeemed = spent + coins * 10, coin_balance = coin_balance + coins
    where id = uid returning coin_balance into balance;
  return balance;
end $$;
revoke all on function public.redeem_like_coins() from public, anon;
grant execute on function public.redeem_like_coins() to authenticated;

create table if not exists public.group_message_reads (
  message_id text references public.messages on delete cascade,
  reader_id uuid references public.profiles on delete cascade,
  primary key(message_id, reader_id)
);
alter table public.group_message_reads enable row level security;
revoke all on public.group_message_reads from public, anon, authenticated;
grant select, insert on public.group_message_reads to authenticated;
drop policy if exists group_receipt_read on public.group_message_reads;
create policy group_receipt_read on public.group_message_reads for select to authenticated using (
  exists (select 1 from public.messages m where m.id = message_id and m.group_id is not null
    and auth.uid() in (m.from_id, reader_id))
);
drop policy if exists group_receipt_write on public.group_message_reads;
create policy group_receipt_write on public.group_message_reads for insert to authenticated with check (
  reader_id = auth.uid() and exists (select 1 from public.messages m where m.id = message_id
    and m.group_id is not null and m.from_id <> auth.uid() and public.is_group_member(m.group_id))
);
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
    and schemaname = 'public' and tablename = 'group_message_reads') then
    alter publication supabase_realtime add table public.group_message_reads;
  end if;
end $$;
commit;
