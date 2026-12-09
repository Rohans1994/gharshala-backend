-- ============================================================================
-- Migration: 20261116000008_kid_lesson_progress.sql
-- Purpose:
--   Creates `public.kid_lesson_progress` to store and update each child's
--   per-subject, per-lesson completion status (`is_completed`, `completed_at`)
--   and report-card test performance metrics (`test_created`, `test_sets_count`,
--   `attempts_count`, `best_mcq_score`, `best_written_score`, `best_total_score`,
--   `max_score`, `best_percentage`, `best_grade`) when updated from the
--   Subject & Lesson Tests section and displayed in the Progress Report Card.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.kid_lesson_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  progress_key text UNIQUE NOT NULL, -- e.g. 'kid-uuid::LEVEL_C::C103::L1'
  kid_id uuid REFERENCES public.kids(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  stage_code text NOT NULL CHECK (stage_code IN ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10')),
  subject_code text NOT NULL,
  subject_name text NOT NULL,
  lesson_number integer NOT NULL CHECK (lesson_number >= 1),
  lesson_title text NOT NULL,
  is_completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  test_created boolean NOT NULL DEFAULT false,
  test_sets_count integer NOT NULL DEFAULT 0,
  attempts_count integer NOT NULL DEFAULT 0,
  best_mcq_score numeric(5,2) NOT NULL DEFAULT 0,
  best_written_score numeric(5,2) NOT NULL DEFAULT 0,
  best_total_score numeric(5,2) NOT NULL DEFAULT 0,
  max_score numeric(5,2) NOT NULL DEFAULT 40,
  best_percentage numeric(5,2) NOT NULL DEFAULT 0,
  best_grade text NOT NULL DEFAULT '-',
  latest_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kid_lesson_progress_kid_stage
  ON public.kid_lesson_progress (kid_id, stage_code, subject_code, lesson_number);

CREATE INDEX IF NOT EXISTS idx_kid_lesson_progress_parent
  ON public.kid_lesson_progress (parent_id, kid_id);

ALTER TABLE public.kid_lesson_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read access to kid_lesson_progress" ON public.kid_lesson_progress;
CREATE POLICY "Allow read access to kid_lesson_progress"
  ON public.kid_lesson_progress
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert/update access to kid_lesson_progress" ON public.kid_lesson_progress;
CREATE POLICY "Allow insert/update access to kid_lesson_progress"
  ON public.kid_lesson_progress
  FOR ALL
  USING (true)
  WITH CHECK (true);
