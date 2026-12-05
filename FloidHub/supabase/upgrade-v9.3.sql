begin;

alter table public.profiles add column if not exists gacha_rare_misses integer not null default 0
  check (gacha_rare_misses between 0 and 19);
revoke update(gacha_rare_misses) on public.profiles from public, anon, authenticated;

insert into public.gacha_catalog(item_id,kind,in_pool,tier) values
  ('midnight-chronograph','frame',true,'legendary'),
  ('argent-sigil','frame',true,'rare'),
  ('astral-koi','frame',true,'rare'),
  ('moonlit-kitsune','frame',true,'rare'),
  ('garnet-wings','frame',true,'rare'),
  ('crimson-hour','frame',true,'rare')
on conflict (item_id) do nothing;

create or replace function public.get_gacha_state() returns jsonb
language sql security definer stable set search_path = '' as $$
  select jsonb_build_object(
    'balance', p.coin_balance, 'rareMisses', p.gacha_rare_misses, 'introAvailable', not p.gacha_intro_used,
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
declare prize_tier text;
declare pity integer;
declare guaranteed boolean;
declare owned boolean;
declare coin_reward integer;
begin
  if p_count is null or p_count not in (1,10) or p_request is null then
    raise exception 'Pilih 1 atau 10 pull.' using errcode = '22023';
  end if;
  select coin_balance, gacha_intro_used, gacha_rare_misses into balance, intro_used, pity from public.profiles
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
    guaranteed := pity = 19;
    chance := random();
    prize_tier := case
      when guaranteed then 'rare'
      when chance < .17 then 'coin'
      when chance < .57 then 'common'
      when chance < .87 then 'rare'
      when chance < .97 then 'epic'
      else 'legendary'
    end;

    if prize_tier = 'coin' then
      coins := coins + 1;
      rolls := rolls || jsonb_build_array(jsonb_build_object('kind','coin','coins',1));
      pity := pity + 1;
      continue;
    end if;

    select c.item_id, c.kind, i.item_id is not null into prize_id, prize_kind, owned
      from public.gacha_catalog c
      left join public.gacha_inventory i on i.owner_id = uid and i.item_id = c.item_id
      where c.in_pool and c.tier = prize_tier
        and (not guaranteed or c.kind = 'frame')
      order by (guaranteed and i.item_id is not null), random()
      limit 1;
    if not found then raise exception 'Tier hadiah belum tersedia.'; end if;

    if owned then
      coin_reward := 1 + floor(random()*10)::integer;
      coins := coins + coin_reward;
      rolls := rolls || jsonb_build_array(jsonb_build_object(
        'kind','coin','coins',coin_reward,'duplicateItemId',prize_id,'guaranteed',guaranteed
      ));
    else
      insert into public.gacha_inventory(owner_id,item_id) values (uid,prize_id);
      rolls := rolls || jsonb_build_array(jsonb_build_object(
        'kind',prize_kind,'itemId',prize_id,'guaranteed',guaranteed
      ));
    end if;

    if guaranteed or (prize_tier = 'rare' and prize_kind = 'frame' and not owned) then
      pity := 0;
    else
      pity := pity + 1;
    end if;
  end loop;

  update public.profiles set coin_balance = balance - price + coins,
    gacha_intro_used = intro_used or p_count = 10, gacha_rare_misses = pity where id = uid;
  result := jsonb_build_object(
    'cost', price, 'rolls', rolls, 'balanceAfter', balance - price + coins,
    'introAvailable', not (intro_used or p_count = 10), 'rareMisses', pity
  );
  insert into public.gacha_purchases(owner_id,request_id,pull_count,result)
    values (uid,p_request,p_count,result);
  return result;
end $$;

commit;
