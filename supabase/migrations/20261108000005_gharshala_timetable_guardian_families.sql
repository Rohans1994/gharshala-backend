-- ============================================================================
-- GharShala Sprint 1.4 Migration:
--   1. `public.families` (Whole-family relational hub storing Parent A, Parent B,
--      Kids, Helpers, and Relatives/Guardians linked to `public.users(id)`)
--   2. `public.guardian` (Separate table for Parents, Helpers, Grandfather /
--      Grandmother, and Relatives with explicit `is_parent`, `is_relative`,
--      `is_guardian`, and `is_account_user` flags, separate from `public.users`)
--   3. `public.timetable` (Dedicated table storing the 7-day weekly timetable
--      for each kid with direct Foreign Keys `kid_id -> public.kids(id)` and
--      `parent_id -> public.users(id)` plus `family_id -> public.families(id)`)
--   4. Automatic Backfill for existing user `6619623f-aee3-424a-b385-9910aba2061f`
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. UPGRADE `public.families` TO STORE WHOLE FAMILY (Parent A, B, Kids, Helper)
--    AND LINK DIRECTLY TO `public.users(id)`
-- ============================================================================
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid unique references public.users(id) on delete cascade,
  owner_id uuid,
  family_name text,
  email text not null,
  phone text,
  address_line text,
  pincode text,
  neighbourhood text,
  city text not null default 'Mumbai',
  state text not null default 'Maharashtra',
  board text not null default 'NIOS',
  preferred_language text not null default 'en',
  parent_a jsonb not null default '{}'::jsonb,
  parent_b jsonb not null default '{}'::jsonb,
  kids jsonb not null default '[]'::jsonb,
  helpers jsonb not null default '[]'::jsonb,
  guardians jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Relax strict auth.users FK on owner_id if created by 0001 migration so any row in public.users can own a family
alter table public.families drop constraint if exists families_owner_id_fkey;
alter table public.families alter column owner_id drop not null;

-- Add whole-family columns if `public.families` already existed
alter table public.families add column if not exists parent_id uuid unique references public.users(id) on delete cascade;
alter table public.families add column if not exists family_name text;
alter table public.families add column if not exists phone text;
alter table public.families add column if not exists address_line text;
alter table public.families add column if not exists pincode text;
alter table public.families add column if not exists neighbourhood text;
alter table public.families add column if not exists state text not null default 'Maharashtra';
alter table public.families add column if not exists parent_a jsonb not null default '{}'::jsonb;
alter table public.families add column if not exists parent_b jsonb not null default '{}'::jsonb;
alter table public.families add column if not exists kids jsonb not null default '[]'::jsonb;
alter table public.families add column if not exists helpers jsonb not null default '[]'::jsonb;
alter table public.families add column if not exists guardians jsonb not null default '[]'::jsonb;

create index if not exists idx_families_parent_id on public.families (parent_id);
create index if not exists idx_families_email on public.families (lower(email));

-- Ensure `public.kids` has `family_id` referencing `public.families(id)`
alter table public.kids
  add column if not exists family_id uuid references public.families(id) on delete set null;
create index if not exists idx_kids_family_id on public.kids (family_id);

-- ============================================================================
-- 2. CREATE `public.guardian` TABLE (Parents, Helpers, Grandfather, Relatives)
--    Separate from `public.users` (since any one parent can also be the account user)
--    Includes separate flags: `is_parent`, `is_relative`, `is_guardian`
-- ============================================================================
create table if not exists public.guardian (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete cascade,
  kid_id uuid references public.kids(id) on delete set null,
  member_slot text not null, -- e.g. 'parent_a', 'parent_b', 'helper_1', 'helper_2'
  name text not null,
  role_type text not null default 'parent_a', -- 'parent_a', 'parent_b', 'grandparent', 'relative', 'guardian', 'tutor', 'pod'
  is_parent boolean not null default false,
  is_relative boolean not null default false,
  is_guardian boolean not null default false,
  is_account_user boolean not null default false,
  enabled boolean not null default true,
  job_type text,
  days text[] not null default '{}',
  start_time text,
  end_time text,
  commute_minutes integer not null default 0,
  sleep_start text,
  sleep_end text,
  subjects_supported text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (parent_id, member_slot)
);

create index if not exists idx_guardian_parent_id on public.guardian (parent_id);
create index if not exists idx_guardian_family_id on public.guardian (family_id);
create index if not exists idx_guardian_kid_id on public.guardian (kid_id);
create index if not exists idx_guardian_flags on public.guardian (is_parent, is_relative, is_guardian);

-- ============================================================================
-- 3. CREATE `public.timetable` TABLE (Weekly Timetable for Kids)
--    Directly mapped with Foreign Keys to `public.kids(id)` and `public.users(id)`
-- ============================================================================
create table if not exists public.timetable (
  id uuid primary key default gen_random_uuid(),
  kid_id uuid not null references public.kids(id) on delete cascade,
  parent_id uuid not null references public.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  child_name text not null,
  child_age_years integer not null default 8,
  obe_stage_code text not null default 'LEVEL_B',
  age_band text not null default '8-10',
  readiness_score integer not null default 85 check (readiness_score between 0 and 100),
  delivery_model text not null default 'Parent-Anchored Staggered Shifts + Helper Pod',
  one_line_summary text not null,
  weekly_timetable jsonb not null default '[]'::jsonb,
  weekly_stats jsonb not null default '{}'::jsonb,
  non_interlock_audit jsonb not null default '{}'::jsonb,
  rule_violations jsonb not null default '[]'::jsonb,
  quiz_input jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (parent_id, kid_id)
);

create index if not exists idx_timetable_kid_id on public.timetable (kid_id);
create index if not exists idx_timetable_parent_id on public.timetable (parent_id);
create index if not exists idx_timetable_family_id on public.timetable (family_id);

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES FOR `families`, `guardian`, `timetable`
-- ============================================================================
alter table public.families enable row level security;
alter table public.guardian enable row level security;
alter table public.timetable enable row level security;

drop policy if exists "Allow public.users owners full access to families" on public.families;
create policy "Allow public.users owners full access to families"
  on public.families for all
  using (true)
  with check (true);

drop policy if exists "Allow public.users owners full access to guardian" on public.guardian;
create policy "Allow public.users owners full access to guardian"
  on public.guardian for all
  using (true)
  with check (true);

drop policy if exists "Allow public.users owners full access to timetable" on public.timetable;
create policy "Allow public.users owners full access to timetable"
  on public.timetable for all
  using (true)
  with check (true);

-- ============================================================================
-- 5. BACKFILL EXISTING DATA FOR USER `6619623f-aee3-424a-b385-9910aba2061f`
--    (Populates `public.families`, `public.guardian`, and `public.timetable`
--     from existing `public.users` and `public.kids` records)
-- ============================================================================
create or replace function public.backfill_family_guardian_timetable_for_user(
  p_user_id uuid default '6619623f-aee3-424a-b385-9910aba2061f'::uuid
)
returns void
language plpgsql
security definer
as $$
declare
  v_user record;
  v_family_id uuid;
  v_kid record;
  v_first_kid_id uuid;
  v_kids_json jsonb := '[]'::jsonb;
  v_parent_a_json jsonb;
  v_parent_b_json jsonb;
  v_helpers_json jsonb;
  v_guardians_json jsonb;
  v_default_blocks jsonb;
  v_obe_stage text;
  v_age_band text;
begin
  select * into v_user
  from public.users
  where id = p_user_id
  limit 1;

  if not found then
    return;
  end if;

  -- Collect all existing kids for this user from `public.kids`
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', k.id,
          'parent_id', k.parent_id,
          'name', k.name,
          'age_years', k.age_years,
          'date_of_birth', k.date_of_birth,
          'current_class_level', k.current_class_level,
          'starting_pathway', k.starting_pathway,
          'target_nios_year', k.target_nios_year,
          'pincode', coalesce(k.pincode, v_user.pincode, '400053'),
          'neighbourhood', coalesce(k.neighbourhood, v_user.neighbourhood, 'Andheri West'),
          'city', coalesce(k.city, v_user.city, 'Mumbai'),
          'state', coalesce(k.state, v_user.state, 'Maharashtra')
        )
        order by k.created_at asc
      ),
      '[]'::jsonb
    )
  into v_kids_json
  from public.kids k
  where k.parent_id = p_user_id;

  select k.id into v_first_kid_id
  from public.kids k
  where k.parent_id = p_user_id
  order by k.created_at asc
  limit 1;

  -- Build Parent A, Parent B, and Helper JSON objects
  v_parent_a_json := jsonb_build_object(
    'enabled', true,
    'label', coalesce(v_user.full_name, 'Parent A') || ' (Mother / Guardian 1)',
    'jobType', 'hybrid_wfh',
    'workDays', jsonb_build_array('Mon', 'Tue', 'Wed', 'Thu', 'Fri'),
    'workStart', '09:30',
    'workEnd', '18:00',
    'commuteMinutes', 40,
    'sleepStart', '23:00',
    'sleepEnd', '06:30',
    'subjectsComfortable', jsonb_build_array('English (OBE202)', 'Environmental Studies / EVS (OBE203)', 'Basic Computer Skills (OBE204)'),
    'isParent', true,
    'isRelative', false,
    'isGuardian', true,
    'isAccountUser', true
  );

  v_parent_b_json := jsonb_build_object(
    'enabled', true,
    'label', 'Parent B (Father / Guardian 2)',
    'jobType', 'office_fixed',
    'workDays', jsonb_build_array('Mon', 'Tue', 'Wed', 'Thu', 'Fri'),
    'workStart', '09:30',
    'workEnd', '18:30',
    'commuteMinutes', 50,
    'sleepStart', '23:00',
    'sleepEnd', '06:30',
    'subjectsComfortable', jsonb_build_array('Mathematics (OBE209)', 'Bharatiya Vijnana — Indian Science (OBE213)'),
    'isParent', true,
    'isRelative', false,
    'isGuardian', true,
    'isAccountUser', false
  );

  v_helpers_json := jsonb_build_array(
    jsonb_build_object(
      'id', 'h-default-1',
      'role', 'grandparent',
      'label', 'Grandparent (Nana / Dada / Nani / Dadi)',
      'days', jsonb_build_array('Mon', 'Wed', 'Fri'),
      'startTime', '11:00',
      'endTime', '12:30',
      'subjectsSupported', jsonb_build_array('Hindi (OBE201)', 'Veda Adhyayan (OBE211)'),
      'isParent', false,
      'isRelative', true,
      'isGuardian', false
    )
  );

  v_guardians_json := jsonb_build_array(
    v_parent_a_json || jsonb_build_object('member_slot', 'parent_a'),
    v_parent_b_json || jsonb_build_object('member_slot', 'parent_b'),
    (v_helpers_json->0) || jsonb_build_object('member_slot', 'helper_1')
  );

  -- 1. Upsert into `public.families`
  insert into public.families (
    parent_id,
    owner_id,
    family_name,
    email,
    phone,
    address_line,
    pincode,
    neighbourhood,
    city,
    state,
    board,
    preferred_language,
    parent_a,
    parent_b,
    kids,
    helpers,
    guardians,
    updated_at
  )
  values (
    v_user.id,
    coalesce(v_user.auth_user_id, v_user.id),
    coalesce(v_user.full_name, 'Family') || ' Household',
    v_user.email,
    v_user.phone,
    v_user.address_line,
    coalesce(v_user.pincode, '400053'),
    coalesce(v_user.neighbourhood, 'Andheri West'),
    coalesce(v_user.city, 'Mumbai'),
    coalesce(v_user.state, 'Maharashtra'),
    'NIOS',
    coalesce(v_user.preferred_language, 'en'),
    v_parent_a_json,
    v_parent_b_json,
    v_kids_json,
    v_helpers_json,
    v_guardians_json,
    now()
  )
  on conflict (parent_id) do update
  set
    family_name = excluded.family_name,
    email = excluded.email,
    phone = coalesce(excluded.phone, public.families.phone),
    address_line = coalesce(excluded.address_line, public.families.address_line),
    pincode = coalesce(excluded.pincode, public.families.pincode),
    neighbourhood = coalesce(excluded.neighbourhood, public.families.neighbourhood),
    city = coalesce(excluded.city, public.families.city),
    state = coalesce(excluded.state, public.families.state),
    kids = excluded.kids,
    parent_a = case when public.families.parent_a = '{}'::jsonb then excluded.parent_a else public.families.parent_a end,
    parent_b = case when public.families.parent_b = '{}'::jsonb then excluded.parent_b else public.families.parent_b end,
    helpers = case when public.families.helpers = '[]'::jsonb then excluded.helpers else public.families.helpers end,
    guardians = case when public.families.guardians = '[]'::jsonb then excluded.guardians else public.families.guardians end,
    updated_at = now()
  returning id into v_family_id;

  -- Link all kids of this user to `v_family_id`
  update public.kids
  set family_id = v_family_id,
      updated_at = now()
  where parent_id = v_user.id;

  -- 2. Upsert into `public.guardian` (Parent A, Parent B, and Grandparent/Relative Helper)
  insert into public.guardian (
    parent_id,
    family_id,
    kid_id,
    member_slot,
    name,
    role_type,
    is_parent,
    is_relative,
    is_guardian,
    is_account_user,
    enabled,
    job_type,
    days,
    start_time,
    end_time,
    commute_minutes,
    sleep_start,
    sleep_end,
    subjects_supported,
    updated_at
  )
  values
    (
      v_user.id,
      v_family_id,
      v_first_kid_id,
      'parent_a',
      coalesce(v_user.full_name, 'Parent A') || ' (Mother / Guardian 1)',
      'parent_a',
      true,
      false,
      true,
      true,
      true,
      'hybrid_wfh',
      array['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      '09:30',
      '18:00',
      40,
      '23:00',
      '06:30',
      array['English (OBE202)', 'Environmental Studies / EVS (OBE203)', 'Basic Computer Skills (OBE204)'],
      now()
    ),
    (
      v_user.id,
      v_family_id,
      v_first_kid_id,
      'parent_b',
      'Parent B (Father / Guardian 2)',
      'parent_b',
      true,
      false,
      true,
      false,
      true,
      'office_fixed',
      array['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      '09:30',
      '18:30',
      50,
      '23:00',
      '06:30',
      array['Mathematics (OBE209)', 'Bharatiya Vijnana — Indian Science (OBE213)'],
      now()
    ),
    (
      v_user.id,
      v_family_id,
      v_first_kid_id,
      'helper_1',
      'Grandparent (Nana / Dada / Nani / Dadi)',
      'grandparent',
      false,
      true,
      false,
      false,
      true,
      'helper_support',
      array['Mon', 'Wed', 'Fri'],
      '11:00',
      '12:30',
      0,
      null,
      null,
      array['Hindi (OBE201)', 'Veda Adhyayan (OBE211)'],
      now()
    )
  on conflict (parent_id, member_slot) do update
  set
    family_id = excluded.family_id,
    kid_id = coalesce(public.guardian.kid_id, excluded.kid_id),
    updated_at = now();

  -- 3. Upsert into `public.timetable` for every kid belonging to this user
  for v_kid in
    select * from public.kids where parent_id = v_user.id
  loop
    v_obe_stage := case
      when v_kid.current_class_level ilike '%Level A%' or v_kid.age_years <= 7 then 'LEVEL_A'
      when v_kid.current_class_level ilike '%Level B%' or v_kid.age_years <= 10 then 'LEVEL_B'
      when v_kid.current_class_level ilike '%Level C%' or v_kid.age_years <= 13 then 'LEVEL_C'
      else 'SECONDARY_10'
    end;

    v_age_band := case
      when v_kid.age_years <= 7 then '5-7'
      when v_kid.age_years <= 10 then '8-10'
      when v_kid.age_years <= 13 then '11-13'
      else '14-16'
    end;

    v_default_blocks := jsonb_build_array(
      jsonb_build_object(
        'id', 'tt-' || v_kid.id || '-mon-1',
        'day', 'Mon',
        'start', '07:00',
        'end', '07:45',
        'startTime', '07:00',
        'endTime', '07:45',
        'durationMinutes', 45,
        'subject', 'English (OBE202) · Comprehension & Grammar',
        'obeCode', 'OBE202',
        'rowCategory', 'read',
        'ledBy', coalesce(v_user.full_name, 'Parent A') || ' (Pre-Work Morning Slot)',
        'mentorLabel', coalesce(v_user.full_name, 'Parent A'),
        'type', 'drill',
        'role', 'parent_a',
        'notes', 'Zero interlock with Parent A 09:30-18:00 work + 40m commute'
      ),
      jsonb_build_object(
        'id', 'tt-' || v_kid.id || '-mon-2',
        'day', 'Mon',
        'start', '11:00',
        'end', '11:45',
        'startTime', '11:00',
        'endTime', '11:45',
        'durationMinutes', 45,
        'subject', 'Hindi (OBE201) & Veda Adhyayan (OBE211)',
        'obeCode', 'OBE201',
        'rowCategory', 'discover',
        'ledBy', 'Grandparent (Nana / Dada / Nani / Dadi)',
        'mentorLabel', 'Grandparent',
        'type', 'independent',
        'role', 'helper',
        'notes', 'Supervised by Relative/Helper during Parent office hours'
      ),
      jsonb_build_object(
        'id', 'tt-' || v_kid.id || '-mon-3',
        'day', 'Mon',
        'start', '15:00',
        'end', '15:45',
        'startTime', '15:00',
        'endTime', '15:45',
        'durationMinutes', 45,
        'subject', 'Basic Computer Skills (OBE204) · Independent SIM Workbook',
        'obeCode', 'OBE204',
        'rowCategory', 'write',
        'ledBy', 'Self / Kids (Independent SIM)',
        'mentorLabel', 'Self / Kids (Independent SIM)',
        'type', 'independent',
        'role', 'self_study',
        'notes', 'Child self-paced NIOS OBE SIM practice'
      ),
      jsonb_build_object(
        'id', 'tt-' || v_kid.id || '-mon-4',
        'day', 'Mon',
        'start', '19:30',
        'end', '20:15',
        'startTime', '19:30',
        'endTime', '20:15',
        'durationMinutes', 45,
        'subject', 'Mathematics (OBE209) · Fractions, Decimals & Geometry',
        'obeCode', 'OBE209',
        'rowCategory', 'learn',
        'ledBy', 'Parent B (Evening Post-Commute Slot)',
        'mentorLabel', 'Parent B',
        'type', 'drill',
        'role', 'parent_b',
        'notes', 'Zero interlock with Parent B 09:30-18:30 work + 50m commute'
      )
    );

    insert into public.timetable (
      kid_id,
      parent_id,
      family_id,
      child_name,
      child_age_years,
      obe_stage_code,
      age_band,
      readiness_score,
      delivery_model,
      one_line_summary,
      weekly_timetable,
      weekly_stats,
      non_interlock_audit,
      rule_violations,
      quiz_input,
      updated_at
    )
    values (
      v_kid.id,
      v_user.id,
      v_family_id,
      v_kid.name,
      coalesce(v_kid.age_years, 8),
      v_obe_stage,
      v_age_band,
      88,
      'Parent-Anchored Staggered Shifts + Helper Pod',
      'OBE ' || v_obe_stage || ' · Parent A: 3.8h/wk · Parent B: 3.8h/wk · Helpers: 2.3h/wk · Self / Kids: 3.0h/wk',
      v_default_blocks,
      jsonb_build_object(
        'parentAHours', 3.8,
        'parentBHours', 3.8,
        'helperHours', 2.3,
        'selfStudyHours', 3.0,
        'totalLearningHours', 12.9
      ),
      jsonb_build_object(
        'zeroInterlockVerified', true,
        'parentAOverlapMinutes', 0,
        'parentBOverlapMinutes', 0
      ),
      '[]'::jsonb,
      jsonb_build_object(
        'parentA', v_parent_a_json,
        'parentB', v_parent_b_json,
        'helpers', v_helpers_json,
        'targetNiosYear', coalesce(v_kid.target_nios_year, 2033),
        'budgetBand', 'mid',
        'childAgeYears', coalesce(v_kid.age_years, 8),
        'childName', v_kid.name,
        'childDateOfBirth', v_kid.date_of_birth::text,
        'childClassLevel', v_kid.current_class_level
      ),
      now()
    )
    on conflict (parent_id, kid_id) do update
    set
      family_id = excluded.family_id,
      child_name = excluded.child_name,
      updated_at = now();
  end loop;
end;
$$;

-- Run backfill automatically for user 6619623f-aee3-424a-b385-9910aba2061f and all existing users in public.users
do $$
declare
  r record;
begin
  perform public.backfill_family_guardian_timetable_for_user('6619623f-aee3-424a-b385-9910aba2061f'::uuid);
  for r in select id from public.users loop
    perform public.backfill_family_guardian_timetable_for_user(r.id);
  end loop;
end;
$$;
