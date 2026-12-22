-- =============================================================================
-- Custom subject curriculum (docs/plans/custom-subject-curriculum-plan.md).
-- A parent's own subject (e.g. "Chess") gets an AI-drafted chapter plan for the child's age and
-- NIOS level: chapters with goals, a session plan, a weekend project and check questions.
-- The timetable, Courses tab and Tests tab all use these chapters.
--   GET/POST /api/v1/custom-subjects/kids/:kidId
--   POST     /api/v1/custom-subjects/kids/:kidId/:subjectId/regenerate   (max 2 per subject)
--   PATCH    /api/v1/custom-subjects/kids/:kidId/:subjectId/chapters/:chapterNumber
-- Backend (service role) only.
-- =============================================================================

create table if not exists public.custom_subjects (
  id uuid primary key default gen_random_uuid(),
  kid_id uuid not null references public.kids (id) on delete cascade,
  parent_id uuid not null references public.users (id) on delete cascade,
  -- Same code the Tests tab uses for custom subjects: CUSTOM-<NAME>.
  subject_code text not null check (subject_code ~ '^CUSTOM-[A-Z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 80),
  stage_code text not null check (stage_code in ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10')),
  child_age_years integer check (child_age_years between 3 and 20),
  chapter_count integer not null default 0 check (chapter_count between 0 and 20),
  -- generating: outline being written · detailing: chapters saved, details being written
  -- ready: complete · failed: nothing usable (can be retried for free)
  status text not null default 'generating' check (status in ('generating', 'detailing', 'ready', 'failed')),
  source text not null default 'ai' check (source in ('ai', 'template')),
  provider text,
  regenerations_used integer not null default 0 check (regenerations_used between 0 and 2),
  generation_input jsonb not null default '{}'::jsonb,
  last_error text,
  generation_started_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint custom_subjects_kid_code_unique unique (kid_id, subject_code)
);

create index if not exists idx_custom_subjects_kid on public.custom_subjects (kid_id);

create table if not exists public.custom_subject_chapters (
  id uuid primary key default gen_random_uuid(),
  custom_subject_id uuid not null references public.custom_subjects (id) on delete cascade,
  chapter_number integer not null check (chapter_number between 1 and 20),
  title text not null check (char_length(title) between 1 and 200),
  summary text not null default '',
  learning_goals jsonb not null default '[]'::jsonb,
  key_ideas jsonb not null default '[]'::jsonb,
  kind text not null default 'skill' check (kind in ('theory', 'skill', 'practical', 'project')),
  -- { learn, practice, revise, explore } — what to do in each session type
  session_plan jsonb not null default '{}'::jsonb,
  adult_led boolean not null default false,
  safety_notes text not null default '',
  -- { title, steps[], materials[], outcome, successChecklist[] }
  project jsonb,
  check_questions jsonb not null default '[]'::jsonb,
  edited_by_parent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint custom_subject_chapters_unique unique (custom_subject_id, chapter_number)
);

create index if not exists idx_custom_subject_chapters_subject
  on public.custom_subject_chapters (custom_subject_id, chapter_number);

comment on table public.custom_subjects is
  'A parent''s own subject for a child, with an AI-drafted (or template) chapter plan for the child''s age and NIOS level.';
comment on table public.custom_subject_chapters is
  'Chapters of a custom subject: goals, session plan, weekend project and check questions. Used by the timetable, Courses and Tests tabs.';

alter table public.custom_subjects enable row level security;
alter table public.custom_subject_chapters enable row level security;

drop policy if exists "Deny direct access to custom_subjects" on public.custom_subjects;
create policy "Deny direct access to custom_subjects" on public.custom_subjects
  for all to anon, authenticated using (false) with check (false);

drop policy if exists "Deny direct access to custom_subject_chapters" on public.custom_subject_chapters;
create policy "Deny direct access to custom_subject_chapters" on public.custom_subject_chapters
  for all to anon, authenticated using (false) with check (false);
