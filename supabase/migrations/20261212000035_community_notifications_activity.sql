-- =============================================================================
-- Circle notifications (in-app) and the host activity log.
--
-- community_notifications   one row per notification for a parent. `dedupe_key` (unique) stops
--                           duplicates such as the day-before meetup reminder or "new circle near
--                           you"; grouped "new posts" notifications are updated in place while unread.
-- community_host_activity   every action a circle host takes (approve / decline requests, pin /
--                           remove posts and comments, edit the description, create / edit / cancel
--                           meetups), so admins can review hosts.
--
-- Backend-only (deny-all RLS); the backend uses the service role.
-- =============================================================================

create table if not exists public.community_notifications (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.users (id) on delete cascade,
  type text not null check (type in (
    'join_approved', 'join_declined', 'new_posts', 'post_comment', 'thread_reply', 'post_removed',
    'new_meetup', 'meetup_updated', 'meetup_cancelled', 'waitlist_promoted', 'meetup_reminder',
    'new_circle_nearby'
  )),
  circle_id uuid references public.communities (id) on delete cascade,
  post_id uuid references public.community_posts (id) on delete cascade,
  meetup_id uuid references public.community_meetups (id) on delete cascade,
  title text not null check (char_length(title) <= 200),
  body text check (body is null or char_length(body) <= 500),
  -- Where tapping the notification takes the parent inside the circle.
  link_tab text not null default 'posts' check (link_tab in ('circles', 'posts', 'meetups', 'members')),
  group_count integer not null default 1,
  dedupe_key text unique,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_community_notifications_parent
  on public.community_notifications (parent_id, created_at desc);
create index if not exists idx_community_notifications_unread
  on public.community_notifications (parent_id) where read_at is null;

create table if not exists public.community_host_activity (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  host_id uuid not null references public.users (id) on delete cascade,
  action text not null check (action in (
    'approve_request', 'decline_request', 'pin_post', 'unpin_post', 'remove_post', 'restore_post',
    'remove_comment', 'restore_comment', 'edit_description', 'create_meetup', 'edit_meetup', 'cancel_meetup'
  )),
  target_type text check (target_type in ('member', 'post', 'comment', 'meetup', 'circle')),
  target_id uuid,
  summary text check (summary is null or char_length(summary) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists idx_community_host_activity_circle
  on public.community_host_activity (community_id, created_at desc);

alter table public.community_notifications enable row level security;
alter table public.community_host_activity enable row level security;
drop policy if exists "Deny direct access to community_notifications" on public.community_notifications;
create policy "Deny direct access to community_notifications" on public.community_notifications
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to community_host_activity" on public.community_host_activity;
create policy "Deny direct access to community_host_activity" on public.community_host_activity
  for all to anon, authenticated using (false) with check (false);

notify pgrst, 'reload schema';
