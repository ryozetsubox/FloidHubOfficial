begin;

alter table public.gacha_catalog drop constraint if exists gacha_catalog_tier_check;
alter table public.gacha_catalog add constraint gacha_catalog_tier_check
  check (tier in ('common','rare','epic','legendary'));

insert into public.gacha_catalog(item_id,kind,in_pool,tier) values
  ('astral-deluge','frame',true,'legendary'),
  ('popular','badge',false,'common'),
  ('charisma','badge',false,'common')
on conflict (item_id) do nothing;

create or replace function public.pull_gacha(p_count integer, p_request uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
declare balance bigint;
declare intro_used boolean;
declare price integer;
declare old_count integer;
declare rolls jsonb := '[]'::jsonb;
declare result jsonb;
declare coins integer := 0;
declare chance double precision;
declare prize_kind text;
declare prize_id text;
declare allowed_tiers text[];
begin
  if p_count is null or p_count not in (1,10) or p_request is null then
    raise exception 'Pilih 1 atau 10 pull.' using errcode = '22023';
  end if;
  select coin_balance, gacha_intro_used into balance, intro_used from public.profiles
    where id = uid for update;
  if not found then raise exception 'Masuk kembali untuk membuka brankas.'; end if;
  select t.pull_count, t.result into old_count, result from public.gacha_purchases t
    where t.owner_id = uid and t.request_id = p_request;
  if found then
    if old_count <> p_count then raise exception 'Permintaan pull tidak cocok.' using errcode = '22023'; end if;
    return result;
  end if;

  price := case when p_count = 1 then 10 when intro_used then 100 else 90 end;
  if balance < price then raise exception 'Saldo koin belum cukup.' using errcode = '22023'; end if;
  for attempt in 1..p_count loop
    chance := random();
    prize_kind := case when chance < .50 then 'coin' when chance < .85 then 'frame' else 'badge' end;
    allowed_tiers := case
      when chance < .502 then array['legendary','epic','rare','common']
      when chance < .51 then array['epic','rare','common']
      when chance < .55 then array['rare','common']
      else array['common']
    end;
    prize_id := null;
    if prize_kind <> 'coin' then
      select c.item_id into prize_id from public.gacha_catalog c
        where c.in_pool and c.kind = prize_kind
          and c.tier = any(allowed_tiers)
          and not exists (select 1 from public.gacha_inventory i where i.owner_id = uid and i.item_id = c.item_id)
        order by array_position(allowed_tiers, c.tier), random() limit 1;
    end if;

    if prize_id is null then
      coins := coins + 1;
      rolls := rolls || jsonb_build_array(jsonb_build_object('kind','coin'));
    else
      insert into public.gacha_inventory(owner_id,item_id) values (uid,prize_id);
      rolls := rolls || jsonb_build_array(jsonb_build_object('kind',prize_kind,'itemId',prize_id));
    end if;
  end loop;

  update public.profiles set coin_balance = balance - price + coins,
    gacha_intro_used = intro_used or p_count = 10 where id = uid;
  result := jsonb_build_object(
    'cost', price, 'rolls', rolls, 'balanceAfter', balance - price + coins,
    'introAvailable', not (intro_used or p_count = 10)
  );
  insert into public.gacha_purchases(owner_id,request_id,pull_count,result)
    values (uid,p_request,p_count,result);
  return result;
end $$;

create table if not exists public.event_badge_unlocks (
  owner_id uuid not null references public.profiles on delete cascade,
  item_id text not null references public.gacha_catalog,
  primary key(owner_id,item_id)
);
alter table public.event_badge_unlocks enable row level security;
revoke all on public.event_badge_unlocks from public, anon, authenticated;
create index if not exists event_follows_target on public.follows(following_id) where follower_id <> following_id;

create or replace function public.unlock_event_badge() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipient uuid;
declare badge text;
begin
  if tg_table_name='follows' then
    if new.follower_id=new.following_id then return new; end if;
    recipient := new.following_id;
    badge := 'popular';
  else
    recipient := new.owner_id;
    badge := 'charisma';
  end if;

  if exists (select 1 from public.event_badge_unlocks where owner_id=recipient and item_id=badge) then return new; end if;
  perform 1 from public.profiles where id=recipient for no key update;
  if badge='popular' then
    if not exists (select 1 from public.follows
      where following_id=recipient and follower_id<>following_id offset 99 limit 1) then return new; end if;
  elsif not exists (select 1 from public.like_credits where owner_id=recipient offset 99 limit 1) then
    return new;
  end if;

  insert into public.event_badge_unlocks values(recipient,badge) on conflict do nothing;
  if found then
    insert into public.notifications(to_id,type,text)
      values(recipient,'badge_event','Badge event siap diklaim.');
  end if;
  return new;
end $$;

drop trigger if exists event_badge_follow on public.follows;
create trigger event_badge_follow after insert on public.follows for each row execute function public.unlock_event_badge();
drop trigger if exists event_badge_like on public.like_credits;
create trigger event_badge_like after insert on public.like_credits for each row execute function public.unlock_event_badge();

with earned as (
  insert into public.event_badge_unlocks(owner_id,item_id)
  select following_id,'popular' from public.follows where follower_id<>following_id
    group by following_id having count(*)>=100
  union all
  select owner_id,'charisma' from public.like_credits group by owner_id having count(*)>=100
  on conflict do nothing returning owner_id
)
insert into public.notifications(to_id,type,text)
select owner_id,'badge_event','Badge event siap diklaim.' from earned;

create or replace function public.pending_event_badges() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(u.item_id order by u.item_id),array[]::text[])
  from public.event_badge_unlocks u where u.owner_id=auth.uid()
    and not exists (select 1 from public.gacha_inventory i where i.owner_id=u.owner_id and i.item_id=u.item_id)
$$;

create or replace function public.claim_event_badge(p_item text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.gacha_inventory(owner_id,item_id)
    select owner_id,item_id from public.event_badge_unlocks where owner_id=auth.uid() and item_id=p_item
    on conflict do nothing;
  if not found then raise exception 'Badge belum terbuka atau sudah diklaim.'; end if;
end $$;

revoke all on function public.unlock_event_badge(), public.pending_event_badges(), public.claim_event_badge(text)
  from public, anon, authenticated;
grant execute on function public.pending_event_badges(), public.claim_event_badge(text) to authenticated;

commit;
