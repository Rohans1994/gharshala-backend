-- =============================================================================
-- Launch waitlist: parents who leave their email on the pre-launch "Coming soon"
-- page (POST /api/v1/waitlist). Written only by the backend (service role);
-- no direct access for anon/authenticated clients.
-- =============================================================================

create table if not exists public.launch_waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  child_stage text
    check (child_stage in ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10', 'NOT_SURE')),
  source text not null default 'coming_soon',
  created_at timestamptz not null default now(),
  constraint launch_waitlist_email_lowercase check (email = lower(email)),
  constraint launch_waitlist_email_key unique (email)
);

comment on table public.launch_waitlist is
  'Pre-launch email sign-ups from the Coming soon page. Backend (service role) only.';

alter table public.launch_waitlist enable row level security;

drop policy if exists "Deny direct access to launch_waitlist" on public.launch_waitlist;
create policy "Deny direct access to launch_waitlist" on public.launch_waitlist
  for all to anon, authenticated using (false) with check (false);
