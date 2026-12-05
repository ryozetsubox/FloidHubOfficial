begin;

alter table public.gacha_catalog
  add column if not exists tier text not null default 'common' check (tier in ('common','rare'));

insert into public.gacha_catalog(item_id, kind, in_pool, tier) values
  ('pixel-inferno','frame',true,'rare'),
  ('comic-pop','frame',true,'common'),
  ('chrome-star','frame',true,'common'),
  ('crimson-swell','frame',true,'common'),
  ('scarlet-web','frame',true,'common'),
  ('red-nebula','frame',true,'common')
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
          and (c.tier = 'common' or chance < .715)
          and not exists (select 1 from public.gacha_inventory i where i.owner_id = uid and i.item_id = c.item_id)
        -- The first 1.5 percentage points of the frame roll favor an unowned Rare.
        order by (c.tier = 'rare') desc, random() limit 1;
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

commit;
