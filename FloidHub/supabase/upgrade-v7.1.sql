-- Applies directly to v6 or v7.
begin;

alter table public.profiles drop constraint if exists profiles_equipped_badge_check;
alter table public.profiles drop constraint if exists profiles_equipped_frame_check;
alter table public.profiles add column if not exists gacha_intro_used boolean not null default false;
alter table public.profiles add column if not exists role_coins_claimed boolean not null default false;
alter table public.profiles add column if not exists role_coins_received integer not null default 0;
update public.profiles set role_coins_received = 100
  where role_coins_claimed and role_coins_received = 0;

create table if not exists public.gacha_catalog (
  item_id text primary key,
  kind text not null check (kind in ('badge','frame')),
  in_pool boolean not null default true
);
insert into public.gacha_catalog(item_id, kind, in_pool) values
  ('linen','frame',true), ('copper','frame',true), ('mist','frame',true), ('jade','frame',true),
  ('indigo','frame',true), ('sakura','frame',true), ('cinder','frame',true), ('noir','frame',true),
  ('citrine','frame',true), ('tide','frame',true),
  ('afterglow','badge',true), ('daybreak','badge',true), ('atlas','badge',true), ('lucky-leaf','badge',true),
  ('soloist','badge',true), ('mariner','badge',true), ('nightshift','badge',true), ('trailblazer','badge',true),
  ('kindred','badge',true), ('freebird','badge',true),
  ('ember','frame',false), ('starboy','badge',false)
on conflict (item_id) do nothing;

create table if not exists public.gacha_inventory (
  owner_id uuid not null references public.profiles on delete cascade,
  item_id text not null references public.gacha_catalog,
  primary key(owner_id, item_id)
);

-- Keep v6 equipment already in use. These legacy items are outside the new pools.
insert into public.gacha_inventory(owner_id,item_id)
select id,'ember' from public.profiles where equipped_frame = 'ember'
union all
select id,'starboy' from public.profiles where equipped_badge = 'starboy'
on conflict do nothing;

create table if not exists public.gacha_purchases (
  owner_id uuid not null references public.profiles on delete cascade,
  request_id uuid not null,
  pull_count integer not null check (pull_count in (1, 10)),
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key(owner_id, request_id)
);
create index if not exists gacha_purchases_recent on public.gacha_purchases(owner_id, created_at desc);

alter table public.gacha_catalog enable row level security;
alter table public.gacha_inventory enable row level security;
alter table public.gacha_purchases enable row level security;
revoke all on public.gacha_catalog, public.gacha_inventory, public.gacha_purchases from public, anon, authenticated;
revoke update(equipped_badge, equipped_frame, gacha_intro_used, role_coins_claimed, role_coins_received, coin_balance)
  on public.profiles from public, anon, authenticated;

create or replace function public.set_equipment(p_badge text, p_frame text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles p set equipped_badge = p_badge, equipped_frame = p_frame
  where p.id = auth.uid()
    and (
      p_badge = 'none' or (p_badge = 'developer' and p.is_developer)
      or (p_badge = 'executive' and p.is_executive)
      or exists (
        select 1 from public.gacha_inventory i join public.gacha_catalog c using(item_id)
        where i.owner_id = p.id and i.item_id = p_badge and c.kind = 'badge'
      )
    ) and (p_frame is null or exists (
      select 1 from public.gacha_inventory i join public.gacha_catalog c using(item_id)
      where i.owner_id = p.id and i.item_id = p_frame and c.kind = 'frame'
    ));
  if not found then raise exception 'Item belum dimiliki atau tidak tersedia untuk akun Anda.'; end if;
end $$;

create or replace function public.get_gacha_state() returns jsonb
language sql security definer stable set search_path = '' as $$
  select jsonb_build_object(
    'balance', p.coin_balance, 'introAvailable', not p.gacha_intro_used,
    'owned', coalesce((select jsonb_agg(i.item_id order by i.item_id) from public.gacha_inventory i where i.owner_id = p.id), '[]'::jsonb),
    'lastPull', (select t.result from public.gacha_purchases t where t.owner_id = p.id
      order by t.created_at desc, t.request_id desc limit 1)
  ) from public.profiles p where p.id = auth.uid()
$$;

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
    prize_kind := case when chance < .70 then 'coin' when chance < .85 then 'frame' else 'badge' end;
    prize_id := null;
    if prize_kind <> 'coin' then
      select c.item_id into prize_id from public.gacha_catalog c
        where c.in_pool and c.kind = prize_kind
          and not exists (select 1 from public.gacha_inventory i where i.owner_id = uid and i.item_id = c.item_id)
        order by random() limit 1;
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

create or replace function public.claim_role_coins() returns bigint
language plpgsql security definer set search_path = '' as $$
declare new_balance bigint;
begin
  update public.profiles set role_coins_claimed = true, role_coins_received = 500,
    coin_balance = coin_balance + (500 - role_coins_received)
    where id = auth.uid() and (is_developer or is_executive) and role_coins_received < 500
    returning coin_balance into new_balance;
  if not found then raise exception 'Hadiah ini sudah diklaim atau tidak tersedia.'; end if;
  return new_balance;
end $$;

revoke all on function public.get_gacha_state(), public.pull_gacha(integer,uuid), public.claim_role_coins()
  from public, anon;
grant execute on function public.get_gacha_state(), public.pull_gacha(integer,uuid), public.claim_role_coins()
  to authenticated;
commit;
