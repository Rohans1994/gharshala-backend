-- =============================================================================
-- Community circles (neighbourhood groups of homeschooling families) by PIN code
-- and distance, using Supabase's `earthdistance` extension (great-circle distance
-- on a spherical Earth; accurate to well under 1% at neighbourhood scale).
--
-- 1. public.pincode_locations   one centroid per Indian PIN code (latitude/longitude),
--                               loaded with `npm run seed:pincode-locations -- <csv>`.
-- 2. public.communities         a circle: centre PIN + radius (default 10 km) + status.
-- 3. public.community_pincodes  the PIN codes a circle covers (filled when it is created).
-- 4. pincodes_within_radius()   PIN codes within N km of a PIN code.
--    communities_near_pincode() circles a family at a PIN code can join, nearest first.
--
-- Circles are proposed by `npm run communities:generate` (clusters families and
-- waitlist sign-ups into 10 km circles) and approved by an admin (status 'active').
-- All tables are backend-only (deny-all RLS); the backend uses the service role.
-- =============================================================================

create extension if not exists cube with schema extensions;
create extension if not exists earthdistance with schema extensions;

-- ---------------------------------------------------------------------------------------------
-- 1. PIN code centroids
-- ---------------------------------------------------------------------------------------------
create table if not exists public.pincode_locations (
  pincode text primary key check (pincode ~ '^[1-9][0-9]{5}$'),
  office_name text,
  district text,
  state text,
  latitude double precision not null check (latitude between 6 and 37.6),
  longitude double precision not null check (longitude between 68 and 97.5),
  post_office_count integer not null default 1 check (post_office_count > 0),
  source text not null default 'data.gov.in all-india-pincode-directory',
  updated_at timestamptz not null default now()
);

comment on table public.pincode_locations is
  'One centroid per PIN code (median of its post offices), from the India Post directory on data.gov.in.';

-- Spatial index for earth_box() lookups (about 19k rows; the queries also work without it).
create index if not exists idx_pincode_locations_earth
  on public.pincode_locations using gist (extensions.ll_to_earth(latitude, longitude));
create index if not exists idx_pincode_locations_district on public.pincode_locations (state, district);

-- ---------------------------------------------------------------------------------------------
-- 2. Circles
-- ---------------------------------------------------------------------------------------------
create table if not exists public.communities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (char_length(trim(name)) between 3 and 120),
  description text check (description is null or char_length(description) <= 2000),
  center_pincode text not null references public.pincode_locations (pincode),
  latitude double precision not null,
  longitude double precision not null,
  radius_km numeric(5, 1) not null default 10 check (radius_km > 0 and radius_km <= 50),
  district text,
  state text,
  status text not null default 'proposed'
    check (status in ('proposed', 'active', 'paused', 'archived')),
  join_policy text not null default 'open_nearby'
    check (join_policy in ('open_nearby', 'request')),
  -- Families counted when the circle was proposed (parents + waitlist sign-ups in range).
  families_at_creation integer not null default 0 check (families_at_creation >= 0),
  created_by text not null default 'generator',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_communities_status on public.communities (status);
create index if not exists idx_communities_earth
  on public.communities using gist (extensions.ll_to_earth(latitude, longitude));

comment on table public.communities is
  'Neighbourhood circles of homeschooling families: a centre PIN code and a radius (default 10 km).';

create table if not exists public.community_pincodes (
  community_id uuid not null references public.communities (id) on delete cascade,
  pincode text not null references public.pincode_locations (pincode),
  distance_km numeric(6, 2) not null check (distance_km >= 0),
  primary key (community_id, pincode)
);

create index if not exists idx_community_pincodes_pincode on public.community_pincodes (pincode);

-- ---------------------------------------------------------------------------------------------
-- 3. Distance queries
-- ---------------------------------------------------------------------------------------------

-- PIN codes within p_radius_km of p_pincode (including itself), nearest first.
create or replace function public.pincodes_within_radius(p_pincode text, p_radius_km double precision default 10)
returns table (pincode text, office_name text, district text, state text, distance_km double precision)
language sql
stable
set search_path = public, extensions
as $$
  with centre as (
    select ll_to_earth(l.latitude, l.longitude) as point
    from public.pincode_locations l
    where l.pincode = p_pincode
  )
  select
    p.pincode,
    p.office_name,
    p.district,
    p.state,
    round((earth_distance(centre.point, ll_to_earth(p.latitude, p.longitude)) / 1000)::numeric, 2)::double precision
  from public.pincode_locations p, centre
  where earth_box(centre.point, p_radius_km * 1000) @> ll_to_earth(p.latitude, p.longitude)
    and earth_distance(centre.point, ll_to_earth(p.latitude, p.longitude)) <= p_radius_km * 1000
  order by 5, 1;
$$;

-- Circles a family at p_pincode can join: the family lies within the circle's own radius.
-- Pass p_include_proposed => true for admin previews; parents only see active circles.
create or replace function public.communities_near_pincode(p_pincode text, p_include_proposed boolean default false)
returns table (
  id uuid,
  slug text,
  name text,
  status text,
  center_pincode text,
  district text,
  state text,
  radius_km numeric,
  distance_km double precision
)
language sql
stable
set search_path = public, extensions
as $$
  with home as (
    select ll_to_earth(l.latitude, l.longitude) as point
    from public.pincode_locations l
    where l.pincode = p_pincode
  )
  select
    c.id,
    c.slug,
    c.name,
    c.status,
    c.center_pincode,
    c.district,
    c.state,
    c.radius_km,
    round((earth_distance(home.point, ll_to_earth(c.latitude, c.longitude)) / 1000)::numeric, 2)::double precision
  from public.communities c, home
  where (c.status = 'active' or (p_include_proposed and c.status = 'proposed'))
    and earth_box(home.point, 50 * 1000) @> ll_to_earth(c.latitude, c.longitude)
    and earth_distance(home.point, ll_to_earth(c.latitude, c.longitude)) <= c.radius_km * 1000
  order by 9, c.name;
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. Backend-only access
-- ---------------------------------------------------------------------------------------------
alter table public.pincode_locations enable row level security;
alter table public.communities enable row level security;
alter table public.community_pincodes enable row level security;

drop policy if exists "Deny direct access to pincode_locations" on public.pincode_locations;
create policy "Deny direct access to pincode_locations" on public.pincode_locations
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to communities" on public.communities;
create policy "Deny direct access to communities" on public.communities
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to community_pincodes" on public.community_pincodes;
create policy "Deny direct access to community_pincodes" on public.community_pincodes
  for all to anon, authenticated using (false) with check (false);

revoke all on function public.pincodes_within_radius(text, double precision) from public, anon, authenticated;
revoke all on function public.communities_near_pincode(text, boolean) from public, anon, authenticated;
grant execute on function public.pincodes_within_radius(text, double precision) to service_role;
grant execute on function public.communities_near_pincode(text, boolean) to service_role;
