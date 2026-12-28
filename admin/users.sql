-- مستخدمو أنجز واشتراكاتهم. تشغيله أكثر من مرة لا يحذف أي بيانات مسجلة.
-- الجدول مغلق تمامًا، والوصول إليه بهذه الدوال فقط:
--   anjez_seen   يسجل بها التطبيق الاستخدام والاسم إن وُجد، ويعرف منها نهاية اشتراكه
--   anjez_forget يحذف بها المستخدم بياناته
--   anjez_list   تقرأ بها صفحة الأدمن القائمة، وanjez_grant تفعّل بها الاشتراك. لا تعملان إلا برمز مشتق من ملف المفتاح

create table if not exists public.anjez_users (
  id uuid primary key,
  name text check (char_length(name) between 2 and 40),
  version text not null default '' check (char_length(version) <= 20),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  paid_until timestamptz
);
alter table public.anjez_users add column if not exists paid_until timestamptz;
alter table public.anjez_users alter column name drop not null;
create index if not exists anjez_users_first on public.anjez_users (first_seen);
alter table public.anjez_users enable row level security;
revoke all on public.anjez_users from public, anon, authenticated;
drop function if exists public.anjez_save(uuid, text, text);

create or replace function public.anjez_seen(p_id uuid, p_name text, p_version text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  n text := btrim(left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]+', ' ', 'g')), 40));
  v text := left(coalesce(p_version, ''), 20);
  t timestamptz;
begin
  if char_length(n) < 2 then n := null; end if;
  update public.anjez_users set name = n, version = v, last_seen = now() where id = p_id returning paid_until into t;
  if not found then
    -- حد يمنع إغراق القائمة بمستخدمين وهميين
    if (select count(*) from public.anjez_users where first_seen > now() - interval '1 hour') >= 2000 then
      raise exception 'busy';
    end if;
    insert into public.anjez_users (id, name, version) values (p_id, n, v) on conflict (id) do nothing;
  end if;
  return json_build_object('until', floor(extract(epoch from t) * 1000)::bigint);
end $$;

-- من عنده اشتراك سارٍ يُحذف اسمه ويبقى رقمه، حتى لا يضيع اشتراكه
create or replace function public.anjez_forget(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.anjez_users where id = p_id and (paid_until is null or paid_until < now());
  update public.anjez_users set name = null where id = p_id;
end $$;

create or replace function public.anjez_admin(p_code text) returns void
language plpgsql set search_path = '' as $$
begin
  if encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex') <> '__CODE__' then
    raise exception 'denied' using errcode = '42501';
  end if;
end $$;

create or replace function public.anjez_list(p_code text) returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform public.anjez_admin(p_code);
  return (select coalesce(json_agg(json_build_object('id', u.id, 'name', u.name, 'version', u.version, 'first', u.first_seen, 'last', u.last_seen, 'until', u.paid_until) order by u.last_seen desc), '[]'::json) from public.anjez_users u);
end $$;

-- يضيف الأيام إلى الاشتراك الساري أو يبدأ من الآن. صفر يلغي الاشتراك
create or replace function public.anjez_grant(p_code text, p_id uuid, p_days integer) returns json
language plpgsql security definer set search_path = '' as $$
declare
  t timestamptz;
begin
  perform public.anjez_admin(p_code);
  if p_days is null or p_days < 0 or p_days > 36500 then raise exception 'days'; end if;
  update public.anjez_users
    set paid_until = case when p_days = 0 then null else least(greatest(coalesce(paid_until, now()), now()) + make_interval(days => p_days), now() + interval '36500 days') end
    where id = p_id returning paid_until into t;
  if not found then raise exception 'missing'; end if;
  return json_build_object('until', t);
end $$;

revoke all on function public.anjez_seen(uuid, text, text), public.anjez_forget(uuid), public.anjez_admin(text), public.anjez_list(text), public.anjez_grant(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.anjez_seen(uuid, text, text), public.anjez_forget(uuid), public.anjez_list(text), public.anjez_grant(text, uuid, integer) to anon;
notify pgrst, 'reload schema';
