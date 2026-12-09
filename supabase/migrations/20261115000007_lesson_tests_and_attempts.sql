-- ============================================================================
-- Migration: 20261115000007_lesson_tests_and_attempts.sql
-- Purpose:
--   1. Creates `public.lesson_tests` to store level-, subject-, and lesson-specific
--      tests (20 Multiple-Choice Questions + 10 Open-Ended Written Questions)
--      along with their correct answers, model rubrics, timer settings (30/60 mins),
--      and question set number (`set_number = 1, 2, 3...` for retests).
--   2. Creates `public.kid_test_attempts` to store each child's test attempt,
--      submitted answers (20 MCQ selections + 10 written responses), immediate
--      evaluated marks, percentage, grade, time taken, and retest mode
--      ('initial' | 'same_set' | 'new_set').
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.lesson_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_key text UNIQUE NOT NULL, -- e.g. 'LEVEL_B::B103::L6::SET1'
  parent_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  kid_id uuid REFERENCES public.kids(id) ON DELETE SET NULL,
  stage_code text NOT NULL CHECK (stage_code IN ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10')),
  subject_code text NOT NULL,
  subject_name text NOT NULL,
  lesson_number integer NOT NULL CHECK (lesson_number >= 1),
  lesson_title text NOT NULL,
  set_number integer NOT NULL DEFAULT 1 CHECK (set_number >= 1),
  duration_minutes integer NOT NULL DEFAULT 30 CHECK (duration_minutes >= 5 AND duration_minutes <= 180),
  total_marks integer NOT NULL DEFAULT 40,
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'in_progress', 'completed')),
  mcq_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  written_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  generation_source text NOT NULL DEFAULT 'hybrid_ai_nios',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lesson_tests_lookup
  ON public.lesson_tests (stage_code, subject_code, lesson_number, set_number);

CREATE INDEX IF NOT EXISTS idx_lesson_tests_kid
  ON public.lesson_tests (kid_id, subject_code, lesson_number);

ALTER TABLE public.lesson_tests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read access to lesson_tests" ON public.lesson_tests;
CREATE POLICY "Allow read access to lesson_tests"
  ON public.lesson_tests
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert/update access to lesson_tests" ON public.lesson_tests;
CREATE POLICY "Allow insert/update access to lesson_tests"
  ON public.lesson_tests
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- ============================================================================
-- Table 2: `public.kid_test_attempts` (Stores Kid Answers, Marks & Retest Info)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.kid_test_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  test_id uuid REFERENCES public.lesson_tests(id) ON DELETE CASCADE,
  kid_id uuid REFERENCES public.kids(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  stage_code text NOT NULL,
  subject_code text NOT NULL,
  subject_name text NOT NULL,
  lesson_number integer NOT NULL,
  lesson_title text NOT NULL,
  set_number integer NOT NULL DEFAULT 1,
  attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  retest_mode text NOT NULL DEFAULT 'initial' CHECK (retest_mode IN ('initial', 'same_set', 'new_set')),
  duration_minutes integer NOT NULL DEFAULT 30,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz NOT NULL DEFAULT now(),
  time_spent_seconds integer NOT NULL DEFAULT 0,
  ended_by text NOT NULL DEFAULT 'kid_submitted' CHECK (ended_by IN ('kid_submitted', 'parent_ended', 'timer_expired')),
  mcq_answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  written_answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  mcq_score numeric(5,2) NOT NULL DEFAULT 0,
  written_score numeric(5,2) NOT NULL DEFAULT 0,
  total_score numeric(5,2) NOT NULL DEFAULT 0,
  max_score numeric(5,2) NOT NULL DEFAULT 40,
  percentage numeric(5,2) NOT NULL DEFAULT 0,
  grade text NOT NULL DEFAULT 'B',
  overall_feedback text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kid_test_attempts_kid
  ON public.kid_test_attempts (kid_id, subject_code, lesson_number, attempt_number DESC);

CREATE INDEX IF NOT EXISTS idx_kid_test_attempts_test
  ON public.kid_test_attempts (test_id);

ALTER TABLE public.kid_test_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read access to kid_test_attempts" ON public.kid_test_attempts;
CREATE POLICY "Allow read access to kid_test_attempts"
  ON public.kid_test_attempts
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert/update access to kid_test_attempts" ON public.kid_test_attempts;
CREATE POLICY "Allow insert/update access to kid_test_attempts"
  ON public.kid_test_attempts
  FOR ALL
  USING (true)
  WITH CHECK (true);
