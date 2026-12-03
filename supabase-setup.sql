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
  project_groups jsonb,
  event_config jsonb,
  max_tables integer not null default 15,
  updated_at timestamptz not null default now()
);

alter table public.app_settings
  add column if not exists project_groups jsonb;

alter table public.app_settings
  add column if not exists event_config jsonb;

alter table public.app_settings
  add column if not exists max_tables integer not null default 15;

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
  add column if not exists door_checked_in_at timestamptz,
  add column if not exists project_name text not null default 'Other / Walk-in',
  add column if not exists table_number integer,
  add column if not exists seat_number integer;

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

-- Clear any legacy duplicate (table_number, seat_number) bookings before creating the unique index
with ranked_seats as (
  select
    id,
    row_number() over (partition by table_number, seat_number order by created_at asc, id asc) as rn
  from public.registrations
  where table_number is not null and seat_number is not null
)
update public.registrations r
set table_number = null, seat_number = null
from ranked_seats rs
where r.id = rs.id and rs.rn > 1;

create unique index if not exists registrations_unique_table_seat_idx
  on public.registrations (table_number, seat_number)
  where table_number is not null and seat_number is not null;

alter table public.registrations enable row level security;
grant select, insert, update, delete on table public.registrations to authenticated;
grant select, insert, delete on table public.registrations to anon;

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

drop policy if exists "Allow admin update registrations" on public.registrations;
create policy "Allow admin update registrations"
  on public.registrations for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "Allow public delete registrations" on public.registrations;
create policy "Allow public delete registrations"
  on public.registrations for delete
  to authenticated
  using (public.is_admin());

-- 4. Project-grouped seating assignment (max 10 seats per table, 1 project per table)
create or replace function public.assign_project_seat(p_project text)
returns table (
  assigned_table integer,
  assigned_seat integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project text := coalesce(nullif(trim(p_project), ''), 'Other / Walk-in');
  v_max_tables integer;
  v_table integer;
  v_seat integer;
begin
  perform pg_advisory_xact_lock(hashtext('vonotec_seating'));

  select coalesce(
    (select greatest(1, least(200, s.max_tables)) from public.app_settings s where s.key = 'event'),
    15
  ) into v_max_tables;

  -- 1. Find earliest table (1..15) with this project that has fewer than 10 total guests
  select r.table_number
  into v_table
  from public.registrations r
  where r.table_number is not null
    and r.table_number between 1 and v_max_tables
  group by r.table_number
  having count(*) < 10
     and bool_or(lower(trim(r.project_name)) = lower(v_project))
  order by r.table_number asc
  limit 1;

  -- 2. Otherwise allocate the lowest unused table in 1..15
  if v_table is null then
    select t.tbl
    into v_table
    from generate_series(1, v_max_tables) as t(tbl)
    where not exists (
      select 1
      from public.registrations r
      where r.table_number = t.tbl
    )
    order by t.tbl asc
    limit 1;
  end if;

  -- 3. If all 15 tables are already in use, share the table in 1..15 with the most open seats
  if v_table is null then
    select r.table_number
    into v_table
    from public.registrations r
    where r.table_number between 1 and v_max_tables
    group by r.table_number
    having count(*) < 10
    order by count(*) asc, r.table_number asc
    limit 1;
  end if;

  -- 4. Only if all 150 seats across tables 1..15 are full, spill to table 16+
  if v_table is null then
    select greatest(v_max_tables + 1, coalesce(max(r.table_number), v_max_tables) + 1)
    into v_table
    from public.registrations r;
  end if;

  -- Pick lowest open seat 1..10 at that table
  select s.seat
  into v_seat
  from generate_series(1, 10) as s(seat)
  where not exists (
    select 1
    from public.registrations r
    where r.table_number = v_table
      and r.seat_number = s.seat
  )
  order by s.seat asc
  limit 1;

  -- Never double-book Seat 1: if the table is unexpectedly full, spill to a new table
  if v_seat is null then
    select greatest(v_max_tables + 1, coalesce(max(r.table_number), v_max_tables) + 1)
    into v_table
    from public.registrations r;
    v_seat := 1;
  end if;

  return query select v_table, v_seat;
end;
$$;

create or replace function public.repack_seating_into_tables(p_updates jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_count integer := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_updates is null or jsonb_typeof(p_updates) <> 'array' then
    return 0;
  end if;

  perform pg_advisory_xact_lock(hashtext('vonotec_seating'));

  -- Clear seats for target guests first so unique (table_number, seat_number) stays valid
  update public.registrations r
  set table_number = null, seat_number = null
  where r.id in (
    select (elem->>'id')::uuid
    from jsonb_array_elements(p_updates) as elem
    where elem->>'id' is not null
  );

  for v_item in select * from jsonb_array_elements(p_updates) loop
    update public.registrations r
    set
      table_number = nullif(v_item->>'table_number', '')::integer,
      seat_number = nullif(v_item->>'seat_number', '')::integer
    where r.id = (v_item->>'id')::uuid;
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.repack_seating_into_tables(jsonb) to authenticated;

create or replace function public.move_or_swap_guest_seat(
  p_guest_id uuid,
  p_target_table integer default null,
  p_target_seat integer default null,
  p_allow_swap boolean default false
)
returns table (
  updated_id uuid,
  table_number integer,
  seat_number integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_moving public.registrations%rowtype;
  v_occupant public.registrations%rowtype;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('vonotec_seating'));

  select * into v_moving
  from public.registrations r
  where r.id = p_guest_id
  for update;

  if not found then
    raise exception 'Guest record not found or already deleted.' using errcode = 'P0002';
  end if;

  if p_target_table is null and p_target_seat is null then
    update public.registrations r
    set table_number = null, seat_number = null
    where r.id = p_guest_id;

    return query select p_guest_id, null::integer, null::integer;
    return;
  end if;

  if p_target_table is null or p_target_table < 1 or p_target_seat is null or p_target_seat < 1 or p_target_seat > 20 then
    raise exception 'Table must be >= 1 and Seat must be between 1 and 20.' using errcode = '22023';
  end if;

  if v_moving.table_number = p_target_table and v_moving.seat_number = p_target_seat then
    return query select v_moving.id, v_moving.table_number, v_moving.seat_number;
    return;
  end if;

  select * into v_occupant
  from public.registrations r
  where r.id <> p_guest_id
    and r.table_number = p_target_table
    and r.seat_number = p_target_seat
  for update;

  if found then
    if not p_allow_swap then
      raise exception 'Table %, Seat % is already occupied by %.', p_target_table, p_target_seat, v_occupant.full_name using errcode = '23505';
    end if;
    if v_moving.table_number is null or v_moving.seat_number is null then
      raise exception '% has no current seat to swap with %.', v_moving.full_name, v_occupant.full_name using errcode = '23505';
    end if;

    -- Park moving guest briefly at null so the unique seat index stays satisfied during swap
    update public.registrations r
    set table_number = null, seat_number = null
    where r.id = v_moving.id;

    update public.registrations r
    set table_number = v_moving.table_number, seat_number = v_moving.seat_number
    where r.id = v_occupant.id;

    update public.registrations r
    set table_number = p_target_table, seat_number = p_target_seat
    where r.id = v_moving.id;

    return query
    select v_moving.id, p_target_table, p_target_seat
    union all
    select v_occupant.id, v_moving.table_number, v_moving.seat_number;
    return;
  end if;

  update public.registrations r
  set table_number = p_target_table, seat_number = p_target_seat
  where r.id = v_moving.id;

  return query select v_moving.id, p_target_table, p_target_seat;
end;
$$;

grant execute on function public.move_or_swap_guest_seat(uuid, integer, integer, boolean) to authenticated;

create or replace function public.trg_assign_registration_seat()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assigned record;
begin
  new.project_name := coalesce(nullif(trim(new.project_name), ''), 'Other / Walk-in');
  if new.table_number is null or new.seat_number is null then
    select * into v_assigned from public.assign_project_seat(new.project_name);
    new.table_number := coalesce(new.table_number, v_assigned.assigned_table);
    new.seat_number := coalesce(new.seat_number, v_assigned.assigned_seat);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_registrations_assign_seat on public.registrations;
create trigger trg_registrations_assign_seat
  before insert on public.registrations
  for each row
  execute function public.trg_assign_registration_seat();

-- 5. Public guest self-registration RPC (writes without exposing other guests' rows)
drop function if exists public.register_guest(text, text, text, text);
create or replace function public.register_guest(
  p_full_name text,
  p_email text default null,
  p_contact_number text default null,
  p_device_id text default null,
  p_project_name text default 'Other / Walk-in'
)
returns table (
  id uuid,
  full_name text,
  email text,
  contact_number text,
  source text,
  project_name text,
  table_number integer,
  seat_number integer,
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
  v_project text := coalesce(nullif(trim(coalesce(p_project_name, '')), ''), 'Other / Walk-in');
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
  insert into public.registrations (full_name, email, contact_number, device_id, source, project_name)
  values (v_name, v_email, v_phone, v_device, 'mobile', v_project)
  returning
    registrations.id,
    registrations.full_name,
    registrations.email,
    registrations.contact_number,
    registrations.source,
    registrations.project_name,
    registrations.table_number,
    registrations.seat_number,
    registrations.created_at;
end;
$$;

grant execute on function public.register_guest(text, text, text, text, text) to anon, authenticated;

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

drop function if exists public.get_guest_pass_status(uuid);
create or replace function public.get_guest_pass_status(p_id uuid)
returns table (
  exists_in_db boolean,
  door_checked_in_at timestamptz,
  project_name text,
  table_number integer,
  seat_number integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    exists(select 1 from public.registrations where id = p_id) as exists_in_db,
    r.door_checked_in_at,
    r.project_name,
    r.table_number,
    r.seat_number
  from (select 1) as dummy
  left join public.registrations r on r.id = p_id;
$$;

grant execute on function public.get_guest_pass_status(uuid) to anon, authenticated;

drop function if exists public.recover_guest_pass(text, text);
drop function if exists public.recover_guest_pass(text, text);
drop function if exists public.recover_guest_pass(text, text, text);
create or replace function public.recover_guest_pass(
  p_full_name text,
  p_contact text default null,
  p_project_name text default null
)
returns table (
  id uuid,
  full_name text,
  email text,
  contact_number text,
  source text,
  project_name text,
  table_number integer,
  seat_number integer,
  door_checked_in_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_name text := lower(trim(regexp_replace(regexp_replace(coalesce(p_full_name, ''), '[.,]+', ' ', 'g'), '\s+', ' ', 'g')));
  v_contact text := nullif(lower(trim(coalesce(p_contact, ''))), '');
  v_digits text := regexp_replace(coalesce(p_contact, ''), '\D', '', 'g');
  v_tail text := case when length(v_digits) >= 10 then right(v_digits, 10) else null end;
  v_project text := nullif(lower(trim(regexp_replace(coalesce(p_project_name, ''), '\s+', ' ', 'g'))), '');
  v_input_tokens text[];
  v_token_match_count integer := 0;
begin
  if char_length(v_name) < 2 then
    return;
  end if;
  if (v_contact is null or char_length(v_contact) < 4) and v_project is null then
    return;
  end if;

  if v_contact is not null and char_length(v_contact) >= 4 then
    return query
    select
      r.id,
      r.full_name,
      r.email,
      r.contact_number,
      r.source,
      r.project_name,
      r.table_number,
      r.seat_number,
      r.door_checked_in_at,
      r.created_at
    from public.registrations r
    where lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))) = v_name
      and (
        (r.email is not null and lower(trim(r.email)) = v_contact)
        or (
          v_tail is not null
          and r.contact_number is not null
          and length(regexp_replace(r.contact_number, '\D', '', 'g')) >= 10
          and right(regexp_replace(r.contact_number, '\D', '', 'g'), 10) = v_tail
        )
      )
    limit 1;
    return;
  end if;

  -- 1. Try exact normalized name + project match first
  return query
  select
    r.id,
    r.full_name,
    r.email,
    r.contact_number,
    r.source,
    r.project_name,
    r.table_number,
    r.seat_number,
    r.door_checked_in_at,
    r.created_at
  from public.registrations r
  where lower(trim(regexp_replace(coalesce(r.project_name, ''), '\s+', ' ', 'g'))) = v_project
    and lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))) = v_name
  limit 1;

  if found then
    return;
  end if;

  -- 2. Fallback: token-subset or nickname-prefix match within the same project
  --    (handles middle names like "Rhianne Joie Delmo" <-> "Rhianne Delmo" and nicknames like "Marj Beloy" <-> "Marjorie Beloy")
  v_input_tokens := array_remove(string_to_array(v_name, ' '), '');
  if coalesce(array_length(v_input_tokens, 1), 0) = 0 then
    return;
  end if;

  select count(*)
  into v_token_match_count
  from public.registrations r
  where lower(trim(regexp_replace(coalesce(r.project_name, ''), '\s+', ' ', 'g'))) = v_project
    and (
      string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ') <@ v_input_tokens
      or v_input_tokens <@ string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ')
      or (
        array_length(v_input_tokens, 1) >= 2
        and exists (
          select 1
          from unnest(string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ')) as db_tok
          where length(db_tok) >= 3 and db_tok = any(v_input_tokens)
        )
        and not exists (
          select 1
          from unnest(string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ')) as db_tok
          where not exists (
            select 1
            from unnest(v_input_tokens) as in_tok
            where db_tok = in_tok
               or (length(db_tok) >= 3 and in_tok like db_tok || '%')
               or (length(in_tok) >= 3 and db_tok like in_tok || '%')
          )
        )
      )
    );

  -- Require >= 2 tokens or a unique single match in that project
  if v_token_match_count = 1 or (v_token_match_count > 1 and array_length(v_input_tokens, 1) >= 2) then
    return query
    select
      r.id,
      r.full_name,
      r.email,
      r.contact_number,
      r.source,
      r.project_name,
      r.table_number,
      r.seat_number,
      r.door_checked_in_at,
      r.created_at
    from public.registrations r
    where lower(trim(regexp_replace(coalesce(r.project_name, ''), '\s+', ' ', 'g'))) = v_project
      and (
        string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ') <@ v_input_tokens
        or v_input_tokens <@ string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ')
        or (
          array_length(v_input_tokens, 1) >= 2
          and exists (
            select 1
            from unnest(string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ')) as db_tok
            where length(db_tok) >= 3 and db_tok = any(v_input_tokens)
          )
          and not exists (
            select 1
            from unnest(string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' ')) as db_tok
            where not exists (
              select 1
              from unnest(v_input_tokens) as in_tok
              where db_tok = in_tok
                 or (length(db_tok) >= 3 and in_tok like db_tok || '%')
                 or (length(in_tok) >= 3 and db_tok like in_tok || '%')
            )
          )
        )
      )
    order by abs(
      coalesce(array_length(string_to_array(lower(trim(regexp_replace(regexp_replace(r.full_name, '[.,]+', ' ', 'g'), '\s+', ' ', 'g'))), ' '), 1), 0)
      - array_length(v_input_tokens, 1)
    ) asc
    limit 1;
  end if;
end;
$$;

grant execute on function public.recover_guest_pass(text, text, text) to anon, authenticated;

drop function if exists public.check_in_gate(uuid);
create or replace function public.check_in_gate(p_id uuid)
returns table (
  outcome text,
  id uuid,
  full_name text,
  email text,
  contact_number text,
  door_checked_in_at timestamptz,
  project_name text,
  table_number integer,
  seat_number integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.registrations%rowtype;
begin
  if not public.is_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::text, null::timestamptz, null::text, null::integer, null::integer;
    return;
  end if;

  select * into v_row
  from public.registrations r
  where r.id = p_id;

  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::text, null::timestamptz, null::text, null::integer, null::integer;
    return;
  end if;

  if v_row.door_checked_in_at is not null then
    return query select
      'already_in'::text,
      v_row.id,
      v_row.full_name,
      v_row.email,
      v_row.contact_number,
      v_row.door_checked_in_at,
      v_row.project_name,
      v_row.table_number,
      v_row.seat_number;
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
    v_row.door_checked_in_at,
    v_row.project_name,
    v_row.table_number,
    v_row.seat_number;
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
