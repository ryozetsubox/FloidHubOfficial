begin;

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
      when chance < .3095 then 'coin'
      when chance < .7095 then 'common'
      when chance < .9095 then 'rare'
      when chance < .9995 then 'epic'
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

-- Executive #2 only. Record the adjustment before changing the inventory or balance.
create table if not exists public.executive_test_compensation (
  owner_id uuid primary key references public.profiles on delete cascade
);
alter table public.executive_test_compensation enable row level security;
revoke all on public.executive_test_compensation from public, anon, authenticated;

do $$
declare executive_uid uuid;
begin
  select id into executive_uid from public.profiles
    where is_executive and account_id = '#2' for update;
  if not found then return; end if;
  insert into public.executive_test_compensation values(executive_uid) on conflict do nothing;
  if not found then return; end if;

  update public.profiles p set
    equipped_frame = case when exists (
      select 1 from public.gacha_catalog c where c.item_id=p.equipped_frame and c.kind='frame' and c.tier='legendary'
    ) then null else p.equipped_frame end,
    coin_balance = p.coin_balance + 500
  where p.id = executive_uid;

  delete from public.gacha_inventory i using public.gacha_catalog c
    where i.owner_id=executive_uid and i.item_id=c.item_id and c.kind='frame' and c.tier='legendary';
end $$;

create table if not exists public.global_messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null references public.profiles on delete cascade,
  request_id uuid not null,
  kind text not null check (kind in ('text','photo','sticker')),
  body text,
  media_path text,
  created_at timestamptz not null default now(),
  unique(sender_id,request_id),
  check ((kind='text' and body is not null and char_length(body) between 1 and 1000 and media_path is null)
    or (kind in ('photo','sticker') and body is null and media_path is not null))
);
create index if not exists global_messages_media on public.global_messages(media_path) where media_path is not null;
create table if not exists public.global_saved_stickers (
  owner_id uuid not null references public.profiles on delete cascade,
  message_id bigint not null references public.global_messages on delete cascade,
  saved_at timestamptz not null default now(),
  primary key(owner_id,message_id)
);
alter table public.global_messages enable row level security;
alter table public.global_saved_stickers enable row level security;
revoke all on public.global_messages, public.global_saved_stickers from public, anon, authenticated;
grant select on public.global_messages, public.global_saved_stickers to authenticated;
drop policy if exists global_messages_read on public.global_messages;
create policy global_messages_read on public.global_messages for select to authenticated using (true);
drop policy if exists global_stickers_read on public.global_saved_stickers;
create policy global_stickers_read on public.global_saved_stickers for select to authenticated using (owner_id=auth.uid());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('floid-global-media','floid-global-media',false,1048576,array['image/webp'])
on conflict(id) do update set public=false, file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists global_media_insert on storage.objects;
create policy global_media_insert on storage.objects for insert to authenticated with check (
  bucket_id='floid-global-media' and name ~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}\.webp$')
);
drop policy if exists global_media_read on storage.objects;
create policy global_media_read on storage.objects for select to authenticated using (
  bucket_id='floid-global-media' and (
    split_part(name,'/',1)=auth.uid()::text or exists(select 1 from public.global_messages m where m.media_path=name)
  )
);
drop policy if exists global_media_remove on storage.objects;
create policy global_media_remove on storage.objects for delete to authenticated using (
  bucket_id='floid-global-media' and split_part(name,'/',1)=auth.uid()::text
    and not exists(select 1 from public.global_messages m where m.media_path=name)
);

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
      where s.owner_id=uid and s.message_id=p_saved and m.kind='sticker' and p_kind='sticker';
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
      select uid,m.id from public.global_messages m where m.id=p_message and m.kind='sticker'
      on conflict do nothing;
    if not found and not exists (
      select 1 from public.global_saved_stickers where owner_id=uid and message_id=p_message
    ) then raise exception 'Stiker tidak ditemukan.'; end if;
  else
    delete from public.global_saved_stickers where owner_id=uid and message_id=p_message;
  end if;
end $$;

revoke all on function public.send_global_message(uuid,text,text,bigint), public.save_global_sticker(bigint,boolean)
  from public, anon;
grant execute on function public.send_global_message(uuid,text,text,bigint), public.save_global_sticker(bigint,boolean)
  to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') and not exists (
    select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='global_messages'
  ) then alter publication supabase_realtime add table public.global_messages; end if;
end $$;

commit;
