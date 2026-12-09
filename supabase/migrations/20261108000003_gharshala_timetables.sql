-- ============================================================================
-- GharShala Sprint 1.2 Migration: Family Schedule Tables & `timetables` Table
-- Supports the 6-Step 15-Minute Slot Constraint Solver
-- ============================================================================

-- 1. Adults table (Parent A & Parent B work, commute, sleep, and subject comfort)
create table if not exists public.adults (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  role_slot text not null check (role_slot in ('parent_a', 'parent_b')),
  enabled boolean not null default true,
  label text not null,
  job_type text not null,
  work_days text[] not null default '{}',
  work_start text not null default '09:00',
  work_end text not null default '18:00',
  commute_minutes integer not null default 30,
  sleep_start text not null default '23:00',
  sleep_end text not null default '06:30',
  subjects_comfortable text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, role_slot)
);

-- 2. Helpers table (Grandparents, Tutors, NIOS Pods)
create table if not exists public.helpers (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  role text not null check (role in ('grandparent', 'tutor', 'pod')),
  label text not null,
  days text[] not null default '{}',
  start_time text not null,
  end_time text not null,
  subjects_supported text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- 3. Fixed Activities table (Child sports, music, peer clubs)
create table if not exists public.fixed_activities (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  child_id uuid not null references public.children(id) on delete cascade,
  title text not null,
  days text[] not null default '{}',
  start_time text not null,
  end_time text not null,
  created_at timestamptz not null default now()
);

-- 4. Timetables table (Stores the 6-step solver output blocks & one-line summary)
create table if not exists public.timetables (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  child_id uuid not null references public.children(id) on delete cascade,
  child_age_years integer not null default 9,
  age_band text not null default '8-10',
  one_line_summary text not null,
  blocks jsonb not null default '[]'::jsonb,
  weekly_stats jsonb not null default '{}'::jsonb,
  rule_violations jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Enable Row-Level Security (RLS)
alter table public.adults enable row level security;
alter table public.helpers enable row level security;
alter table public.fixed_activities enable row level security;
alter table public.timetables enable row level security;

-- Owner-only RLS policies tied to public.families.owner_id = auth.uid()
create policy "Parents manage own adults"
  on public.adults for all
  using (exists (select 1 from public.families f where f.id = adults.family_id and f.owner_id = auth.uid()))
  with check (exists (select 1 from public.families f where f.id = adults.family_id and f.owner_id = auth.uid()));

create policy "Parents manage own helpers"
  on public.helpers for all
  using (exists (select 1 from public.families f where f.id = helpers.family_id and f.owner_id = auth.uid()))
  with check (exists (select 1 from public.families f where f.id = helpers.family_id and f.owner_id = auth.uid()));

create policy "Parents manage own fixed_activities"
  on public.fixed_activities for all
  using (exists (select 1 from public.families f where f.id = fixed_activities.family_id and f.owner_id = auth.uid()))
  with check (exists (select 1 from public.families f where f.id = fixed_activities.family_id and f.owner_id = auth.uid()));

create policy "Parents manage own timetables"
  on public.timetables for all
  using (exists (select 1 from public.families f where f.id = timetables.family_id and f.owner_id = auth.uid()))
  with check (exists (select 1 from public.families f where f.id = timetables.family_id and f.owner_id = auth.uid()));
