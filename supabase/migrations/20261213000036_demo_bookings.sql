-- =============================================================================
-- Free demo session bookings from the landing page (below the walkthrough video).
--   GET  /api/v1/demo-bookings/slots?date=YYYY-MM-DD   free / taken 30-minute slots for a day
--   POST /api/v1/demo-bookings                         { name, email, phone, date, time }
-- Written only by the backend (service role); no direct access for anon/authenticated clients.
-- Times are India time (Asia/Kolkata). One active booking per date + time slot.
-- =============================================================================

create table if not exists public.demo_bookings (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (char_length(full_name) between 2 and 100),
  email text not null check (email = lower(email) and char_length(email) <= 254),
  -- Stored as +91 followed by a 10-digit Indian mobile number.
  phone text not null check (phone ~ '^\+91[6-9][0-9]{9}$'),
  demo_date date not null,
  -- Start of the 30-minute session, India time.
  slot_time time not null,
  timezone text not null default 'Asia/Kolkata',
  status text not null default 'requested'
    check (status in ('requested', 'confirmed', 'completed', 'cancelled', 'no_show')),
  source text not null default 'landing_page',
  admin_note text check (admin_note is null or char_length(admin_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.demo_bookings is
  'Free demo session requests from the landing page (India time). Backend (service role) only.';

-- A slot can be held by only one active booking; cancelled / completed / no-show free it up.
create unique index if not exists demo_bookings_active_slot_key
  on public.demo_bookings (demo_date, slot_time)
  where status in ('requested', 'confirmed');

create index if not exists idx_demo_bookings_date on public.demo_bookings (demo_date, slot_time);
create index if not exists idx_demo_bookings_email on public.demo_bookings (email, created_at desc);

alter table public.demo_bookings enable row level security;

drop policy if exists "Deny direct access to demo_bookings" on public.demo_bookings;
create policy "Deny direct access to demo_bookings" on public.demo_bookings
  for all to anon, authenticated using (false) with check (false);
