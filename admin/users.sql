-- قائمة أسماء مستخدمي أنجز. تشغيله أكثر من مرة لا يحذف الأسماء المسجلة.
-- الجدول مغلق تمامًا، والوصول إليه بثلاث دوال فقط:
--   anjez_save   يسجل بها التطبيق الاسم الذي كتبه المستخدم
--   anjez_forget يحذف بها المستخدم اسمه
--   anjez_list   تقرأ بها صفحة الأدمن الأسماء، ولا تعمل إلا برمز مشتق من ملف المفتاح

create table if not exists public.anjez_users (
  id uuid primary key,
  name text not null check (char_length(name) between 2 and 40),
  version text not null default '' check (char_length(version) <= 20),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create index if not exists anjez_users_first on public.anjez_users (first_seen);
alter table public.anjez_users enable row level security;
revoke all on public.anjez_users from public, anon, authenticated;

create or replace function public.anjez_save(p_id uuid, p_name text, p_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  n text := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]+', ' ', 'g'));
begin
  update public.anjez_users set name = n, version = left(coalesce(p_version, ''), 20), last_seen = now() where id = p_id;
  if found then return; end if;
  -- حد يمنع إغراق القائمة بأسماء وهمية
  if (select count(*) from public.anjez_users where first_seen > now() - interval '1 hour') >= 500 then
    raise exception 'busy';
  end if;
  insert into public.anjez_users (id, name, version) values (p_id, n, left(coalesce(p_version, ''), 20))
  on conflict (id) do nothing;
end $$;

create or replace function public.anjez_forget(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.anjez_users where id = p_id;
$$;

create or replace function public.anjez_list(p_code text) returns json
language plpgsql security definer set search_path = '' as $$
begin
  if encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex') <> '__CODE__' then
    raise exception 'denied' using errcode = '42501';
  end if;
  return (select coalesce(json_agg(json_build_object('name', u.name, 'version', u.version, 'first', u.first_seen, 'last', u.last_seen) order by u.last_seen desc), '[]'::json) from public.anjez_users u);
end $$;

revoke all on function public.anjez_save(uuid, text, text), public.anjez_forget(uuid), public.anjez_list(text) from public;
grant execute on function public.anjez_save(uuid, text, text), public.anjez_forget(uuid), public.anjez_list(text) to anon;
notify pgrst, 'reload schema';
