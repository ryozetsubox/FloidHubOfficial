begin;
alter table public.profiles add column if not exists equipped_badge text
  check (equipped_badge in ('none','starboy','developer','executive'));
alter table public.profiles add column if not exists equipped_frame text
  check (equipped_frame = 'ember');
create or replace function public.set_equipment(p_badge text, p_frame text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set equipped_badge = p_badge, equipped_frame = p_frame
  where id = auth.uid()
    and (p_badge in ('none','starboy') or (p_badge = 'developer' and is_developer)
      or (p_badge = 'executive' and is_executive))
    and (p_frame is null or p_frame = 'ember');
  if not found then raise exception 'Perlengkapan ini tidak tersedia untuk akun Anda.'; end if;
end $$;
revoke all on function public.set_equipment(text,text) from public, anon;
grant execute on function public.set_equipment(text,text) to authenticated;

alter table public.posts add column if not exists edited_at timestamptz;
create or replace function public.edit_own_post(p_id text, p_content text, p_tag text, p_image text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_content is null or char_length(p_content) > 500 or char_length(p_tag) > 50
    or (p_image is not null and length(p_image) > 3000000)
    or (trim(p_content) = '' and coalesce(p_image,'') = '') then
    raise exception 'Isi postingan tidak valid.';
  end if;
  update public.posts set content = p_content, tag = nullif(p_tag,''), image_url = nullif(p_image,''), edited_at = now()
    where id = p_id and author_id = auth.uid() and created_at > now() - interval '168 hours';
  if not found then raise exception 'Postingan hanya dapat diedit pemiliknya dalam 7 hari.'; end if;
end $$;
revoke update on public.posts from public, anon, authenticated;
revoke all on function public.edit_own_post(text,text,text,text) from public, anon;
grant execute on function public.edit_own_post(text,text,text,text) to authenticated;

alter table public.messages add column if not exists sticker_path text;
create unique index if not exists message_sticker_unique on public.messages(sticker_path) where sticker_path is not null;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('floid-stickers','floid-stickers',false,131072,array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.owns_sticker_file(p_path text) returns boolean
language sql security definer stable set search_path = '' as $$
  select split_part(p_path,'/',1) = auth.uid()::text and exists (
    select 1 from storage.objects where bucket_id = 'floid-stickers' and name = p_path
  )
$$;
revoke all on function public.owns_sticker_file(text) from public, anon;
grant execute on function public.owns_sticker_file(text) to authenticated;
drop policy if exists "kirim" on public.messages;
create policy "kirim" on public.messages for insert to authenticated with check (
  from_id = auth.uid() and (group_id is null or public.is_group_member(group_id))
  and (sticker_path is null or (text = '' and public.owns_sticker_file(sticker_path)))
);
drop policy if exists sticker_upload on storage.objects;
create policy sticker_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'floid-stickers' and split_part(name,'/',1) = auth.uid()::text
);
drop policy if exists sticker_read on storage.objects;
create policy sticker_read on storage.objects for select to authenticated using (
  bucket_id = 'floid-stickers' and (split_part(name,'/',1) = auth.uid()::text
    or exists (select 1 from public.messages m where m.sticker_path = name))
);
drop policy if exists sticker_remove_unsent on storage.objects;
create policy sticker_remove_unsent on storage.objects for delete to authenticated using (
  bucket_id = 'floid-stickers' and split_part(name,'/',1) = auth.uid()::text
    and not exists (select 1 from public.messages m where m.sticker_path = name)
);
commit;
