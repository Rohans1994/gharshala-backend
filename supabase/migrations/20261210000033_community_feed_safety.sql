-- =============================================================================
-- Circle feed (in-app only) + safety tools.
--
-- community_posts     posts inside a circle (text, optional photo in a private bucket)
-- community_comments  comments on posts
-- community_reports   members report a post, comment or member; admins review them
-- community_blocks    a parent hides another parent (both directions are hidden in feeds)
-- users.community_guidelines_accepted_at   set when a parent accepts the community guidelines
--                                          (required before posting or commenting)
-- storage bucket community-post-photos     private; the backend serves short-lived signed URLs
--
-- Post / comment status:
--   visible  shown to circle members
--   held     hidden automatically after several member reports, until an admin reviews it
--   removed  removed by a host or admin (kept for the moderation record)
-- Authors deleting their own post/comment sets deleted_at (soft delete).
--
-- All rules (members only, verified ID, rate limits, report threshold) are enforced by the
-- backend; tables are backend-only (deny-all RLS).
-- =============================================================================

alter table public.users
  add column if not exists community_guidelines_accepted_at timestamptz;

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  author_id uuid not null references public.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  photo_path text,
  photo_mime text,
  pinned boolean not null default false,
  pinned_at timestamptz,
  status text not null default 'visible' check (status in ('visible', 'held', 'removed')),
  moderated_by text,
  moderated_at timestamptz,
  moderation_reason text,
  deleted_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_community_posts_feed
  on public.community_posts (community_id, pinned desc, created_at desc);
create index if not exists idx_community_posts_author on public.community_posts (author_id, created_at desc);

create table if not exists public.community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts (id) on delete cascade,
  community_id uuid not null references public.communities (id) on delete cascade,
  author_id uuid not null references public.users (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'visible' check (status in ('visible', 'held', 'removed')),
  moderated_by text,
  moderated_at timestamptz,
  moderation_reason text,
  deleted_at timestamptz,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_community_comments_post on public.community_comments (post_id, created_at);
create index if not exists idx_community_comments_author on public.community_comments (author_id, created_at desc);

create table if not exists public.community_reports (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  reporter_id uuid not null references public.users (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'comment', 'member')),
  -- post id, comment id, or the reported parent's users.id for 'member'
  target_id uuid not null,
  -- the parent whose content / behaviour is reported
  reported_parent_id uuid references public.users (id) on delete set null,
  reason text not null
    check (reason in ('spam', 'harassment', 'inappropriate', 'child_safety', 'scam', 'privacy', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  resolution text,
  resolution_note text,
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index if not exists idx_community_reports_open on public.community_reports (status, created_at desc);
create index if not exists idx_community_reports_target on public.community_reports (target_type, target_id);

create table if not exists public.community_blocks (
  blocker_id uuid not null references public.users (id) on delete cascade,
  blocked_id uuid not null references public.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists idx_community_blocks_blocked on public.community_blocks (blocked_id);

-- Private bucket for post photos (5 MB, images only).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('community-post-photos', 'community-post-photos', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

alter table public.community_posts enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_reports enable row level security;
alter table public.community_blocks enable row level security;

drop policy if exists "Deny direct access to community_posts" on public.community_posts;
create policy "Deny direct access to community_posts" on public.community_posts
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to community_comments" on public.community_comments;
create policy "Deny direct access to community_comments" on public.community_comments
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to community_reports" on public.community_reports;
create policy "Deny direct access to community_reports" on public.community_reports
  for all to anon, authenticated using (false) with check (false);
drop policy if exists "Deny direct access to community_blocks" on public.community_blocks;
create policy "Deny direct access to community_blocks" on public.community_blocks
  for all to anon, authenticated using (false) with check (false);

-- Make the new tables visible to the API immediately.
notify pgrst, 'reload schema';
