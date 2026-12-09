-- ============================================================================
-- GharShala MVP Schema & RLS Migration (Supabase Mumbai Region ap-south-1)
-- Launch City: Mumbai | Board: NIOS Only (National Institute of Open Schooling)
-- Non-Negotiable Rules:
--   1. Children never have their own login or messaging. All child data sits
--      under the parent account (families.owner_id = auth.uid()).
--   2. Mandatory parental consent record (parent_uid, consented_at,
--      consent_version) is enforced by trigger & RLS before saving any child.
--   3. Row Level Security (RLS) enabled on every table scoped strictly to
--      family.owner_id = auth.uid().
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. FAMILIES TABLE (Account owner = Parent)
-- ============================================================================
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null,
  city text not null default 'Mumbai',
  board text not null default 'NIOS' check (board = 'NIOS'),
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'mr')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 2. PARENTAL CONSENTS TABLE (Mandatory before adding child profiles)
-- ============================================================================
create table if not exists public.parental_consents (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  parent_uid uuid not null references auth.users(id) on delete cascade,
  consent_version text not null default 'v1.0-2026-11',
  consent_text text not null,
  consented_at timestamptz not null default now(),
  unique (family_id, consent_version)
);

-- ============================================================================
-- 3. CHILDREN TABLE (Sub-profiles under family; never have own login/messaging)
-- ============================================================================
create table if not exists public.children (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  date_of_birth date not null,
  current_class_level text not null,
  photo_storage_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Database trigger enforcing that parental consent exists before any child row is inserted
create or replace function public.enforce_parental_consent_before_child()
returns trigger
language plpgsql
security definer
as $$
begin
  if not exists (
    select 1 from public.parental_consents pc
    where pc.family_id = new.family_id
  ) then
    raise exception 'Parental consent must be recorded before saving a child profile.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_check_consent_before_child on public.children;
create trigger trg_check_consent_before_child
before insert on public.children
for each row execute function public.enforce_parental_consent_before_child();

-- ============================================================================
-- 4. QUIZ RESPONSES TABLE (10-question onboarding check)
-- ============================================================================
create table if not exists public.quiz_responses (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  child_id uuid references public.children(id) on delete set null,
  parent_a jsonb not null,
  parent_b jsonb not null,
  helpers jsonb not null default '[]'::jsonb,
  child_activities jsonb not null default '[]'::jsonb,
  target_nios_year integer not null check (target_nios_year between 2026 and 2040),
  budget_band text not null check (budget_band in ('low', 'mid', 'high')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 5. READINESS REPORTS & PERSONALISED TIMETABLES TABLE
-- ============================================================================
create table if not exists public.readiness_reports (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  child_id uuid references public.children(id) on delete set null,
  quiz_response_id uuid not null references public.quiz_responses(id) on delete cascade,
  readiness_score integer not null check (readiness_score between 0 and 100),
  delivery_model text not null,
  budget_tier text not null check (budget_tier in ('low', 'mid', 'high')),
  reasons jsonb not null default '[]'::jsonb,
  weekly_timetable jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) POLICIES (family.owner_id = auth.uid())
-- ============================================================================
alter table public.families enable row level security;
alter table public.parental_consents enable row level security;
alter table public.children enable row level security;
alter table public.quiz_responses enable row level security;
alter table public.readiness_reports enable row level security;

-- Helper function to check family ownership cleanly
create or replace function public.is_family_owner(target_family_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.families f
    where f.id = target_family_id
      and f.owner_id = auth.uid()
  );
$$;

-- 1. Policies for `families`
create policy "Parents can select their own family"
  on public.families for select
  to authenticated
  using (owner_id = auth.uid());

create policy "Parents can insert their own family"
  on public.families for insert
  to authenticated
  with check (owner_id = auth.uid());

create policy "Parents can update their own family"
  on public.families for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

-- 2. Policies for `parental_consents`
create policy "Parents can read their own consent records"
  on public.parental_consents for select
  to authenticated
  using (parent_uid = auth.uid() and public.is_family_owner(family_id));

create policy "Parents can insert their own consent records"
  on public.parental_consents for insert
  to authenticated
  with check (parent_uid = auth.uid() and public.is_family_owner(family_id));

-- 3. Policies for `children` (additionally requires consent row to exist)
create policy "Parents can read own family children"
  on public.children for select
  to authenticated
  using (public.is_family_owner(family_id));

create policy "Parents can insert own family children after consent"
  on public.children for insert
  to authenticated
  with check (
    public.is_family_owner(family_id)
    and exists (
      select 1 from public.parental_consents pc
      where pc.family_id = children.family_id
        and pc.parent_uid = auth.uid()
    )
  );

create policy "Parents can update own family children"
  on public.children for update
  to authenticated
  using (public.is_family_owner(family_id))
  with check (public.is_family_owner(family_id));

create policy "Parents can delete own family children"
  on public.children for delete
  to authenticated
  using (public.is_family_owner(family_id));

-- 4. Policies for `quiz_responses`
create policy "Parents can manage own family quiz responses"
  on public.quiz_responses for all
  to authenticated
  using (public.is_family_owner(family_id))
  with check (public.is_family_owner(family_id));

-- 5. Policies for `readiness_reports`
create policy "Parents can manage own family readiness reports"
  on public.readiness_reports for all
  to authenticated
  using (public.is_family_owner(family_id))
  with check (public.is_family_owner(family_id));

-- 6. Storage Bucket Policy (`child-photos` bucket scoped to auth.uid() folder)
insert into storage.buckets (id, name, public)
values ('child-photos', 'child-photos', false)
on conflict (id) do nothing;

create policy "Parents can read/write own child photos folder"
  on storage.objects for all
  to authenticated
  using (bucket_id = 'child-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'child-photos' and (storage.foldername(name))[1] = auth.uid()::text);
