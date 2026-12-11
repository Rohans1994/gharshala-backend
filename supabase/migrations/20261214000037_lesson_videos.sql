-- =============================================================================
-- Lesson explainer videos shown in the Courses tab (Chapter-Wise Curriculum table).
-- One row per video: NIOS subject code + lesson number + language + audience.
-- The video itself is hosted by a provider (Bunny Stream today); only its ID is stored here,
-- so moving to another host later is a data change.
--   Written by scripts/uploadLessonVideos.ts and read by GET /api/v1/lesson-videos.
--   Backend (service role) only; no direct access for anon/authenticated clients.
-- =============================================================================

create table if not exists public.lesson_videos (
  id uuid primary key default gen_random_uuid(),
  stage_code text not null check (stage_code in ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10')),
  -- NIOS subject code, e.g. A104 (Computer Skills, Level A).
  subject_code text not null check (subject_code ~ '^[A-Z]?[0-9]{3}$'),
  lesson_number integer not null check (lesson_number between 1 and 60),
  -- ISO 639-1 code of the spoken language, e.g. 'hi' for Hindi.
  language text not null default 'hi' check (language ~ '^[a-z]{2}$'),
  -- 'kid' = for the child; 'parent' = how to teach the lesson.
  audience text not null default 'kid' check (audience in ('kid', 'parent')),
  title text not null check (char_length(title) between 1 and 200),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  provider text not null default 'bunny' check (provider in ('bunny', 'youtube', 'supabase')),
  provider_library_id text,
  provider_video_id text not null,
  source_file_name text,
  -- processing: uploaded, still being encoded; published: visible to parents.
  status text not null default 'processing'
    check (status in ('processing', 'published', 'failed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lesson_videos_lesson_key unique (subject_code, lesson_number, language, audience),
  constraint lesson_videos_provider_video_key unique (provider, provider_video_id)
);

comment on table public.lesson_videos is
  'Lesson explainer videos (subject + lesson + language + audience) hosted on Bunny Stream. Backend only.';

create index if not exists idx_lesson_videos_stage on public.lesson_videos (stage_code, status, subject_code, lesson_number);

alter table public.lesson_videos enable row level security;

drop policy if exists "Deny direct access to lesson_videos" on public.lesson_videos;
create policy "Deny direct access to lesson_videos" on public.lesson_videos
  for all to anon, authenticated using (false) with check (false);
