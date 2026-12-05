begin;

alter table public.gacha_catalog drop constraint if exists gacha_catalog_tier_check;
alter table public.gacha_catalog add constraint gacha_catalog_tier_check
  check (tier in ('common','rare','epic'));

insert into public.gacha_catalog(item_id,kind,in_pool,tier) values
  ('blackhole','frame',true,'epic'),
  ('prism-rift','frame',true,'epic'),
  ('amethyst-void','frame',true,'epic')
on conflict (item_id) do update set tier=excluded.tier;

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

create or replace function public.redeem_like_coins() returns bigint
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
declare spent bigint;
declare coins bigint;
declare balance bigint;
begin
  select likes_redeemed into spent from public.profiles where id = uid for update;
  if not found then raise exception 'Masuk kembali untuk menukar like.'; end if;
  select count(*) - spent into coins from public.like_credits where owner_id = uid;
  if coins < 1 then raise exception 'Butuh minimal 1 like untuk ditukar.'; end if;
  update public.profiles set likes_redeemed = spent + coins, coin_balance = coin_balance + coins
    where id = uid returning coin_balance into balance;
  return balance;
end $$;
-- Timestamp only newly earned credits. Older credits remain redeemable at the new rate.
alter table public.like_credits add column if not exists earned_at timestamptz;
alter table public.like_credits alter column earned_at set default statement_timestamp();
create index if not exists like_credits_quest_day on public.like_credits(reactor_id, earned_at);

create table if not exists public.daily_quest_claims (
  user_id uuid not null references public.profiles on delete cascade,
  quest_day date not null,
  primary key(user_id,quest_day)
);
alter table public.daily_quest_claims enable row level security;
revoke all on public.daily_quest_claims from public, anon, authenticated;

create or replace function public.daily_quest_state() returns jsonb
language sql stable security definer set search_path = '' as $$
  with clock as (select (statement_timestamp() at time zone 'Asia/Jakarta')::date as today)
  select jsonb_build_object(
    'ready', exists (
      select 1 from public.like_credits where reactor_id = auth.uid()
        and earned_at >= (today::timestamp at time zone 'Asia/Jakarta')
    ),
    'claimed', exists (select 1 from public.daily_quest_claims where user_id = auth.uid() and quest_day = today)
  ) from clock where auth.uid() is not null
$$;

create or replace function public.claim_daily_quest() returns bigint
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
declare today date := (statement_timestamp() at time zone 'Asia/Jakarta')::date;
declare balance bigint;
begin
  perform 1 from public.profiles where id = uid for update;
  if not found then raise exception 'Masuk kembali untuk mengambil hadiah quest.'; end if;
  if not exists (
    select 1 from public.like_credits where reactor_id = uid
      and earned_at >= (today::timestamp at time zone 'Asia/Jakarta')
  ) then raise exception 'Like satu postingan baru dari pengguna lain hari ini.'; end if;
  insert into public.daily_quest_claims values(uid,today) on conflict do nothing;
  if not found then raise exception 'Hadiah quest hari ini sudah diklaim.'; end if;
  update public.profiles set coin_balance = coin_balance + 5 where id = uid
    returning coin_balance into balance;
  return balance;
end $$;

revoke all on function public.daily_quest_state(), public.claim_daily_quest() from public, anon;
grant execute on function public.daily_quest_state(), public.claim_daily_quest() to authenticated;

commit;
