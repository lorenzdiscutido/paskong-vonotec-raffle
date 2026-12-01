-- Run this script once in your Supabase Dashboard -> SQL Editor -> New Query -> Run

-- 1. Admin authorization table & helper
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
  );
$$;

grant execute on function public.is_admin() to anon, authenticated;

-- 2. Event open/paused setting
create table if not exists public.app_settings (
  key text primary key,
  registration_open boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, registration_open)
values ('event', true)
on conflict (key) do nothing;

alter table public.app_settings enable row level security;
grant usage on schema public to anon, authenticated;
grant select, insert, update on table public.app_settings to anon, authenticated;

drop policy if exists "Allow public read app_settings" on public.app_settings;
create policy "Allow public read app_settings"
  on public.app_settings for select
  using (true);

drop policy if exists "Allow public upsert app_settings" on public.app_settings;
create policy "Allow public upsert app_settings"
  on public.app_settings for insert
  to authenticated
  with check (key = 'event' and public.is_admin());

drop policy if exists "Allow public update app_settings" on public.app_settings;
create policy "Allow public update app_settings"
  on public.app_settings for update
  to authenticated
  using (key = 'event' and public.is_admin())
  with check (key = 'event' and public.is_admin());

-- 3. Guest registrations table & strict duplicate indexes
create table if not exists public.registrations (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text,
  contact_number text,
  device_id text,
  source text not null default 'mobile' check (source in ('mobile', 'kiosk')),
  door_checked_in_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.registrations
  add column if not exists device_id text;

alter table public.registrations
  add column if not exists door_checked_in_at timestamptz;

create unique index if not exists registrations_unique_name_idx
  on public.registrations (lower(trim(full_name)));

create unique index if not exists registrations_unique_email_idx
  on public.registrations (lower(trim(email)))
  where email is not null and trim(email) <> '';

drop index if exists public.registrations_unique_phone_idx;
create unique index if not exists registrations_unique_phone_idx
  on public.registrations (right(regexp_replace(contact_number, '\D', '', 'g'), 10))
  where contact_number is not null and length(regexp_replace(contact_number, '\D', '', 'g')) >= 10;

create unique index if not exists registrations_unique_mobile_device_idx
  on public.registrations (device_id)
  where source = 'mobile' and device_id is not null and trim(device_id) <> '';

alter table public.registrations enable row level security;
grant select, insert, delete on table public.registrations to anon, authenticated;

drop policy if exists "Allow public read registrations" on public.registrations;
create policy "Allow public read registrations"
  on public.registrations for select
  to authenticated
  using (public.is_admin());

drop policy if exists "Allow public insert registrations" on public.registrations;
create policy "Allow public insert registrations"
  on public.registrations for insert
  to authenticated
  with check (public.is_admin() and char_length(trim(full_name)) >= 2);

drop policy if exists "Allow public delete registrations" on public.registrations;
create policy "Allow public delete registrations"
  on public.registrations for delete
  to authenticated
  using (public.is_admin());

-- 4. Public guest self-registration RPC (writes without exposing other guests' rows)
create or replace function public.register_guest(
  p_full_name text,
  p_email text default null,
  p_contact_number text default null,
  p_device_id text default null
)
returns table (
  id uuid,
  full_name text,
  email text,
  contact_number text,
  source text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_open boolean;
  v_name text := trim(regexp_replace(coalesce(p_full_name, ''), '\s+', ' ', 'g'));
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_phone text := nullif(trim(regexp_replace(coalesce(p_contact_number, ''), '\s+', ' ', 'g')), '');
  v_phone_digits text := regexp_replace(coalesce(v_phone, ''), '\D', '', 'g');
  v_phone_core text;
  v_email_domain text;
  v_device text := nullif(trim(coalesce(p_device_id, '')), '');
begin
  select coalesce(
    (select s.registration_open from public.app_settings s where s.key = 'event'),
    true
  ) into v_open;

  if not v_open then
    raise exception 'REGISTRATION_PAUSED' using errcode = 'P0001';
  end if;

  if char_length(v_name) < 2 then
    raise exception 'INVALID_NAME' using errcode = 'P0001';
  end if;

  if v_email is not null then
    if v_email !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then
      raise exception 'INVALID_EMAIL' using errcode = 'P0001';
    end if;
    v_email_domain := split_part(v_email, '@', 2);
    if v_email_domain in ('example.com', 'example.org', 'example.net', 'test.com', 'fake.com', 'mailinator.com', 'tempmail.com', 'yopmail.com', 'guerrillamail.com') then
      raise exception 'INVALID_EMAIL' using errcode = 'P0001';
    end if;
  end if;

  if v_phone is not null then
    if v_phone_digits ~ '^09\d{9}$' then
      v_phone_core := substring(v_phone_digits from 2);
    elsif v_phone_digits ~ '^639\d{9}$' then
      v_phone_core := substring(v_phone_digits from 3);
    elsif v_phone_digits ~ '^9\d{9}$' then
      v_phone_core := v_phone_digits;
    else
      raise exception 'INVALID_PHONE' using errcode = 'P0001';
    end if;

    if v_phone_core ~ '^9(\d)\1{8}$'
       or v_phone_core in ('9123456789', '9987654321', '9876543210') then
      raise exception 'INVALID_PHONE' using errcode = 'P0001';
    end if;
  end if;

  if v_email is null and v_phone is null then
    raise exception 'CONTACT_REQUIRED' using errcode = 'P0001';
  end if;

  return query
  insert into public.registrations (full_name, email, contact_number, device_id, source)
  values (v_name, v_email, v_phone, v_device, 'mobile')
  returning
    registrations.id,
    registrations.full_name,
    registrations.email,
    registrations.contact_number,
    registrations.source,
    registrations.created_at;
end;
$$;

grant execute on function public.register_guest(text, text, text, text) to anon, authenticated;

create or replace function public.check_guest_pass(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.registrations
    where id = p_id
  );
$$;

grant execute on function public.check_guest_pass(uuid) to anon, authenticated;

create or replace function public.get_guest_pass_status(p_id uuid)
returns table (
  exists_in_db boolean,
  door_checked_in_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    exists(select 1 from public.registrations where id = p_id) as exists_in_db,
    (select r.door_checked_in_at from public.registrations r where r.id = p_id) as door_checked_in_at;
$$;

grant execute on function public.get_guest_pass_status(uuid) to anon, authenticated;

create or replace function public.check_in_gate(p_id uuid)
returns table (
  outcome text,
  id uuid,
  full_name text,
  email text,
  contact_number text,
  door_checked_in_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.registrations%rowtype;
begin
  if not public.is_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  select * into v_row
  from public.registrations r
  where r.id = p_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if v_row.door_checked_in_at is not null then
    return query select
      'already_in'::text,
      v_row.id,
      v_row.full_name,
      v_row.email,
      v_row.contact_number,
      v_row.door_checked_in_at;
    return;
  end if;

  update public.registrations r
  set door_checked_in_at = now()
  where r.id = p_id
  returning * into v_row;

  return query select
    'checked_in'::text,
    v_row.id,
    v_row.full_name,
    v_row.email,
    v_row.contact_number,
    v_row.door_checked_in_at;
end;
$$;

grant execute on function public.check_in_gate(uuid) to authenticated;

-- 5. Enable Realtime updates for the Raffle Stage, Usher Kiosk, and Pause/Reopen toggle
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'registrations'
  ) then
    alter publication supabase_realtime add table public.registrations;
  end if;
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'app_settings'
  ) then
    alter publication supabase_realtime add table public.app_settings;
  end if;
end $$;

-- After creating your admin user in Supabase Dashboard -> Authentication -> Users, grant admin access:
-- insert into public.admin_users (user_id, email)
-- select id, email from auth.users where email = 'admin@vonotec.com'
-- on conflict (user_id) do nothing;
