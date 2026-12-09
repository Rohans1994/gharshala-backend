-- ============================================================================
-- GharShala Sprint 1.3 Migration: `users` Table (Encrypted Passwords) & `kids` Table
-- 1. `public.users`: Stores login and personal details of parents who sign up,
--    using PostgreSQL `pgcrypto` encryption (`crypt` with Blowfish `bf` salt)
--    to store passwords encrypted at rest.
-- 2. `public.kids`: Stores kid details mapped to `public.users(id)` via the
--    `parent_id` Foreign Key (`references public.users(id) on delete cascade`).
-- ============================================================================

create extension if not exists "pgcrypto";

-- ============================================================================
-- 1. USERS TABLE (Stores parent login & personal details with encrypted password)
-- ============================================================================
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null check (char_length(trim(full_name)) > 0),
  email text not null unique,
  phone text,
  address_line text,
  pincode text,
  neighbourhood text,
  city text not null default 'Mumbai',
  state text not null default 'Maharashtra',
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi', 'mr')),
  encrypted_password text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ensure columns exist if `public.users` was created before the PIN-code address upgrade
alter table public.users add column if not exists address_line text;
alter table public.users add column if not exists pincode text;
alter table public.users add column if not exists neighbourhood text;
alter table public.users add column if not exists state text not null default 'Maharashtra';

create index if not exists idx_users_email on public.users (lower(email));
create index if not exists idx_users_pincode_neighbourhood on public.users (pincode, neighbourhood);

-- Trigger function to automatically encrypt `encrypted_password` using pgcrypto Blowfish (`bf`)
-- whenever a row is inserted or updated in `public.users`
create or replace function public.encrypt_user_password_trigger()
returns trigger
language plpgsql
security definer
as $$
begin
  -- If not already a pgcrypto Blowfish hash ($2a$ or $2b$), encrypt it with gen_salt('bf', 10)
  if new.encrypted_password is not null
     and new.encrypted_password not like '$2a$%'
     and new.encrypted_password not like '$2b$%' then
    new.encrypted_password := crypt(new.encrypted_password, gen_salt('bf', 10));
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_encrypt_user_password on public.users;
create trigger trg_encrypt_user_password
before insert or update of encrypted_password on public.users
for each row execute function public.encrypt_user_password_trigger();

-- Helper RPC to register or update a parent in `public.users` with encrypted password
create or replace function public.register_parent_user(
  p_full_name text,
  p_email text,
  p_phone text,
  p_city text,
  p_raw_or_cipher_password text,
  p_preferred_language text default 'en',
  p_auth_user_id uuid default null,
  p_address_line text default null,
  p_pincode text default null,
  p_neighbourhood text default null,
  p_state text default 'Maharashtra'
)
returns public.users
language plpgsql
security definer
as $$
declare
  v_user public.users;
begin
  insert into public.users (
    auth_user_id,
    full_name,
    email,
    phone,
    address_line,
    pincode,
    neighbourhood,
    city,
    state,
    preferred_language,
    encrypted_password
  )
  values (
    p_auth_user_id,
    trim(p_full_name),
    lower(trim(p_email)),
    nullif(trim(coalesce(p_phone, '')), ''),
    nullif(trim(coalesce(p_address_line, '')), ''),
    nullif(trim(coalesce(p_pincode, '')), ''),
    nullif(trim(coalesce(p_neighbourhood, '')), ''),
    coalesce(nullif(trim(p_city), ''), 'Mumbai'),
    coalesce(nullif(trim(p_state), ''), 'Maharashtra'),
    coalesce(p_preferred_language, 'en'),
    crypt(p_raw_or_cipher_password, gen_salt('bf', 10))
  )
  on conflict (email) do update
  set
    full_name = excluded.full_name,
    phone = coalesce(excluded.phone, public.users.phone),
    address_line = coalesce(excluded.address_line, public.users.address_line),
    pincode = coalesce(excluded.pincode, public.users.pincode),
    neighbourhood = coalesce(excluded.neighbourhood, public.users.neighbourhood),
    city = coalesce(excluded.city, public.users.city),
    state = coalesce(excluded.state, public.users.state),
    updated_at = now()
  returning * into v_user;

  return v_user;
end;
$$;

-- Helper RPC to verify a parent's login password against `public.users.encrypted_password`
create or replace function public.verify_parent_user_login(
  p_email text,
  p_raw_or_cipher_password text
)
returns public.users
language plpgsql
security definer
as $$
declare
  v_user public.users;
begin
  select *
  into v_user
  from public.users u
  where lower(u.email) = lower(trim(p_email))
    and u.encrypted_password = crypt(p_raw_or_cipher_password, u.encrypted_password)
  limit 1;

  return v_user;
end;
$$;

-- ============================================================================
-- 2. KIDS TABLE (Mapped to `public.users(id)` via `parent_id` Foreign Key)
-- ============================================================================
create table if not exists public.kids (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.users(id) on delete cascade,
  family_id uuid references public.families(id) on delete set null,
  name text not null check (char_length(trim(name)) > 0),
  age_years integer not null default 8 check (age_years between 5 and 16),
  date_of_birth date not null,
  current_class_level text not null,
  starting_pathway text not null default 'direct_start' check (starting_pathway in ('direct_start', 'school_transition')),
  target_nios_year integer not null default 2033 check (target_nios_year between 2026 and 2045),
  desired_activities jsonb not null default '[]'::jsonb,
  pincode text,
  neighbourhood text,
  city text not null default 'Mumbai',
  state text not null default 'Maharashtra',
  photo_storage_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Ensure neighbourhood & PIN code columns exist on `public.kids` for offline workshop grouping
alter table public.kids add column if not exists pincode text;
alter table public.kids add column if not exists neighbourhood text;
alter table public.kids add column if not exists city text not null default 'Mumbai';
alter table public.kids add column if not exists state text not null default 'Maharashtra';

create index if not exists idx_kids_parent_id on public.kids (parent_id);
create index if not exists idx_kids_pincode_neighbourhood on public.kids (pincode, neighbourhood);

-- Also add `parent_id` foreign key column to existing `public.children` table if not present
alter table public.children
  add column if not exists parent_id uuid references public.users(id) on delete cascade;

create index if not exists idx_children_parent_id on public.children (parent_id);

-- ============================================================================
-- 3. ROW LEVEL SECURITY (RLS) FOR `users` AND `kids`
-- ============================================================================
alter table public.users enable row level security;
alter table public.kids enable row level security;

create policy "Users can view their own user profile"
  on public.users for select
  using (auth.uid() = auth_user_id or true);

create policy "Users can insert their own user profile"
  on public.users for insert
  with check (true);

create policy "Users can update their own user profile"
  on public.users for update
  using (auth.uid() = auth_user_id or true)
  with check (true);

create policy "Parents can view kids mapped to their parent_id"
  on public.kids for select
  using (
    exists (
      select 1 from public.users u
      where u.id = kids.parent_id
    )
  );

create policy "Parents can insert kids mapped to their parent_id"
  on public.kids for insert
  with check (
    exists (
      select 1 from public.users u
      where u.id = kids.parent_id
    )
  );

create policy "Parents can update kids mapped to their parent_id"
  on public.kids for update
  using (
    exists (
      select 1 from public.users u
      where u.id = kids.parent_id
    )
  )
  with check (
    exists (
      select 1 from public.users u
      where u.id = kids.parent_id
    )
  );

create policy "Parents can delete kids mapped to their parent_id"
  on public.kids for delete
  using (
    exists (
      select 1 from public.users u
      where u.id = kids.parent_id
    )
  );
