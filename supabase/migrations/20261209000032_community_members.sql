-- =============================================================================
-- Circle membership: which parents belong to which neighbourhood circle.
--
-- Rules (enforced by the backend, communities.service.ts):
--   * Only parents with an admin-verified Government ID (users.verification_status = 'verified')
--     can join or request to join.
--   * Only 'active' circles whose radius covers the parent's profile PIN code can be joined.
--   * join_policy 'open_nearby' -> membership is 'active' immediately;
--     join_policy 'request'     -> membership is 'pending' until an admin approves it.
--
-- status:  pending  (asked to join an on-request circle)
--          active   (member)
--          left     (left, or cancelled a pending request; can join again)
--          rejected (admin declined the request; can ask again)
--          removed  (admin removed the member; cannot rejoin without an admin)
-- role:    member | host (hosts are assigned by an admin; used by later features)
--
-- One row per (circle, parent); re-joining updates the same row. Backend-only (deny-all RLS).
-- =============================================================================

create table if not exists public.community_members (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  parent_id uuid not null references public.users (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'left', 'rejected', 'removed')),
  role text not null default 'member'
    check (role in ('member', 'host')),
  requested_at timestamptz not null default now(),
  joined_at timestamptz,
  left_at timestamptz,
  decided_at timestamptz,
  decided_by text,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (community_id, parent_id)
);

create index if not exists idx_community_members_parent on public.community_members (parent_id);
create index if not exists idx_community_members_circle_status on public.community_members (community_id, status);

alter table public.community_members enable row level security;
drop policy if exists "Deny direct access to community_members" on public.community_members;
create policy "Deny direct access to community_members" on public.community_members
  for all to anon, authenticated using (false) with check (false);
