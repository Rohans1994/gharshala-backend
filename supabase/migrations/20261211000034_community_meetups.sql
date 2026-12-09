-- =============================================================================
-- Circle meetups: real-world get-togethers organised by circle hosts.
--
-- community_meetups        one meetup (public places only; exact address shown only to families
--                          who are going, the organiser, hosts and admins)
-- community_meetup_rsvps   one row per family: going / waitlist / not_going + number of children
-- meetup_rsvp()            atomic RSVP: locks the meetup, books a place or joins the waitlist,
--                          and promotes the next waitlisted family when a place frees up
-- meetup_fill_waitlist()   promotes waitlisted families after the organiser raises capacity
--
-- community_reports.target_type also accepts 'meetup' (members can report a meetup).
-- Who may create / edit / RSVP is enforced by the backend (meetupRules.ts); tables are
-- backend-only (deny-all RLS).
-- =============================================================================

create table if not exists public.community_meetups (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  organiser_id uuid not null references public.users (id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  description text check (description is null or char_length(description) <= 2000),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  venue_type text not null
    check (venue_type in ('park', 'library', 'museum', 'community_hall', 'sports_ground', 'cafe', 'other_public')),
  venue_name text not null check (char_length(venue_name) between 2 and 120),
  venue_area text not null check (char_length(venue_area) between 2 and 120),
  venue_address text check (venue_address is null or char_length(venue_address) <= 300),
  public_place_confirmed boolean not null default false check (public_place_confirmed),
  stages text[] not null default '{}',
  max_families integer not null check (max_families between 2 and 100),
  what_to_bring text check (what_to_bring is null or char_length(what_to_bring) <= 500),
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  cancelled_reason text,
  cancelled_by text,
  cancelled_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists idx_community_meetups_circle on public.community_meetups (community_id, starts_at);

create table if not exists public.community_meetup_rsvps (
  id uuid primary key default gen_random_uuid(),
  meetup_id uuid not null references public.community_meetups (id) on delete cascade,
  parent_id uuid not null references public.users (id) on delete cascade,
  status text not null check (status in ('going', 'waitlist', 'not_going')),
  children_count integer not null default 1 check (children_count between 0 and 10),
  waitlisted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (meetup_id, parent_id)
);
create index if not exists idx_meetup_rsvps_meetup on public.community_meetup_rsvps (meetup_id, status);
create index if not exists idx_meetup_rsvps_parent on public.community_meetup_rsvps (parent_id, status);

-- Promote waitlisted families (oldest first) while there are free places. Caller holds the lock.
create or replace function public.meetup_fill_waitlist(p_meetup_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max integer;
  v_going integer;
  v_promoted integer := 0;
  v_next uuid;
begin
  select max_families into v_max from public.community_meetups where id = p_meetup_id for update;
  if v_max is null then
    return 0;
  end if;
  loop
    select count(*) into v_going from public.community_meetup_rsvps where meetup_id = p_meetup_id and status = 'going';
    exit when v_going >= v_max;
    select id into v_next from public.community_meetup_rsvps
      where meetup_id = p_meetup_id and status = 'waitlist'
      order by waitlisted_at nulls last, created_at
      limit 1;
    exit when v_next is null;
    update public.community_meetup_rsvps
      set status = 'going', waitlisted_at = null, updated_at = now()
      where id = v_next;
    v_promoted := v_promoted + 1;
  end loop;
  return v_promoted;
end;
$$;

-- RSVP atomically. p_status: 'going' (books a place, or the waitlist when full) or 'not_going'.
-- Returns the family's resulting status: 'going', 'waitlist' or 'not_going'.
create or replace function public.meetup_rsvp(
  p_meetup_id uuid,
  p_parent_id uuid,
  p_status text,
  p_children integer
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max integer;
  v_going integer;
  v_current text;
  v_result text;
begin
  if p_status not in ('going', 'not_going') then
    raise exception 'Invalid RSVP status' using errcode = 'P0001';
  end if;
  if p_children is null or p_children < 0 or p_children > 10 then
    raise exception 'Children must be between 0 and 10' using errcode = 'P0001';
  end if;

  -- Lock the meetup so concurrent RSVPs cannot overbook it.
  select max_families into v_max from public.community_meetups where id = p_meetup_id for update;
  if v_max is null then
    raise exception 'Meetup not found' using errcode = 'P0001';
  end if;

  select status into v_current from public.community_meetup_rsvps
    where meetup_id = p_meetup_id and parent_id = p_parent_id;

  if p_status = 'not_going' then
    v_result := 'not_going';
  elsif v_current in ('going', 'waitlist') then
    v_result := v_current; -- already booked / waiting: only the children count changes
  else
    select count(*) into v_going from public.community_meetup_rsvps
      where meetup_id = p_meetup_id and status = 'going';
    v_result := case when v_going < v_max then 'going' else 'waitlist' end;
  end if;

  insert into public.community_meetup_rsvps (meetup_id, parent_id, status, children_count, waitlisted_at)
  values (p_meetup_id, p_parent_id, v_result, p_children, case when v_result = 'waitlist' then now() end)
  on conflict (meetup_id, parent_id) do update
    set status = excluded.status,
        children_count = excluded.children_count,
        waitlisted_at = case
          when excluded.status = 'waitlist' and public.community_meetup_rsvps.status = 'waitlist'
            then public.community_meetup_rsvps.waitlisted_at
          when excluded.status = 'waitlist' then now()
          else null
        end,
        updated_at = now();

  -- A place may have freed up.
  if v_current = 'going' and v_result = 'not_going' then
    perform public.meetup_fill_waitlist(p_meetup_id);
  end if;
  return v_result;
end;
$$;

-- Members can report a meetup too.
alter table public.community_reports drop constraint if exists community_reports_target_type_check;
alter table public.community_reports
  add constraint community_reports_target_type_check
  check (target_type in ('post', 'comment', 'member', 'meetup'));

alter table public.community_meetups enable row level security;
alter table public.community_meetup_rsvps enable row level security;
drop policy if exists "Deny direct access to community_meetups" on public.community_meetups;
create policy "Deny direct access to community_meetups" on public.community_meetups
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to community_meetup_rsvps" on public.community_meetup_rsvps;
create policy "Deny direct access to community_meetup_rsvps" on public.community_meetup_rsvps
  for all to anon, authenticated using (false) with check (false);

revoke all on function public.meetup_rsvp(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.meetup_fill_waitlist(uuid) from public, anon, authenticated;
grant execute on function public.meetup_rsvp(uuid, uuid, text, integer) to service_role;
grant execute on function public.meetup_fill_waitlist(uuid) to service_role;

notify pgrst, 'reload schema';
