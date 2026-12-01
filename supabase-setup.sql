-- Run this script once in your Supabase Dashboard -> SQL Editor -> New Query -> Run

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
  with check (key = 'event');

drop policy if exists "Allow public update app_settings" on public.app_settings;
create policy "Allow public update app_settings"
  on public.app_settings for update
  using (key = 'event')
  with check (key = 'event');

create table if not exists public.registrations (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text,
  contact_number text,
  device_id text,
  source text not null default 'mobile' check (source in ('mobile', 'kiosk')),
  created_at timestamptz not null default now()
);

alter table public.registrations
  add column if not exists device_id text;

-- Prevent duplicate registrations by full name, normalized email, phone digits, or mobile device
create unique index if not exists registrations_unique_name_idx
  on public.registrations (lower(trim(full_name)));

create unique index if not exists registrations_unique_email_idx
  on public.registrations (lower(trim(email)))
  where email is not null and trim(email) <> '';

create unique index if not exists registrations_unique_phone_idx
  on public.registrations (regexp_replace(contact_number, '\D', '', 'g'))
  where contact_number is not null and regexp_replace(contact_number, '\D', '', 'g') <> '';

create unique index if not exists registrations_unique_mobile_device_idx
  on public.registrations (device_id)
  where source = 'mobile' and device_id is not null and trim(device_id) <> '';

-- Enable Row Level Security
alter table public.registrations enable row level security;

-- Grant table access to anon & authenticated roles
grant select, insert, delete on table public.registrations to anon, authenticated;

-- Allow guests, kiosks, and the stage app to read, insert, and manage event registrations
drop policy if exists "Allow public read registrations" on public.registrations;
create policy "Allow public read registrations"
  on public.registrations for select
  using (true);

drop policy if exists "Allow public insert registrations" on public.registrations;
create policy "Allow public insert registrations"
  on public.registrations for insert
  with check (
    char_length(trim(full_name)) >= 2
    and (
      source = 'kiosk'
      or (
        coalesce(
          (select s.registration_open from public.app_settings s where s.key = 'event'),
          true
        ) = true
        and (
          trim(coalesce(email, '')) <> ''
          or char_length(regexp_replace(coalesce(contact_number, ''), '\D', '', 'g')) >= 7
        )
      )
    )
  );

drop policy if exists "Allow public delete registrations" on public.registrations;
create policy "Allow public delete registrations"
  on public.registrations for delete
  using (true);

-- Enable Realtime updates for the Raffle Stage, Usher Kiosk, and Pause/Reopen toggle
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
