-- =============================================================================
-- Missed study days (Timetable tab → "Missed a day?").
-- A parent marks a weekday of a plan week as missed and chooses where its lessons go:
--   weekend   – all of that day's sessions move to free time on the same week's Sat/Sun
--   next_week – the day's lessons happen on the next study day and every later day moves one
--               study day later (the plan ends one study day later per missed day)
-- The timetable is rebuilt from these rows, so it is the same on every device.
--   GET/PUT/DELETE /api/v1/lessons/kids/:kidId/missed-days
-- Backend (service role) only.
-- =============================================================================

create table if not exists public.kid_missed_days (
  id uuid primary key default gen_random_uuid(),
  kid_id uuid not null references public.kids (id) on delete cascade,
  parent_id uuid not null references public.users (id) on delete cascade,
  week_number integer not null check (week_number between 1 and 80),
  day text not null check (day in ('Mon', 'Tue', 'Wed', 'Thu', 'Fri')),
  choice text not null check (choice in ('weekend', 'next_week')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kid_missed_days_unique unique (kid_id, week_number, day)
);

create index if not exists idx_kid_missed_days_kid on public.kid_missed_days (kid_id, week_number);

comment on table public.kid_missed_days is
  'Weekdays a parent marked as missed, and whether their lessons moved to the weekend or to the next study days.';

alter table public.kid_missed_days enable row level security;

drop policy if exists "Deny direct access to kid_missed_days" on public.kid_missed_days;
create policy "Deny direct access to kid_missed_days" on public.kid_missed_days
  for all to anon, authenticated using (false) with check (false);
