-- ============================================================================
-- Migration: 20261117000009_tutor_bookings.sql
-- Purpose:
--   Creates `public.tutor_bookings` so parents can book, reschedule, and
--   manage subject-specific NIOS tutors by child, level, delivery mode
--   ('Online' | 'Offline'), and preferred timing slots.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.tutor_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_key text UNIQUE NOT NULL,
  kid_id text NOT NULL,
  kid_name text NOT NULL,
  parent_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  tutor_id text NOT NULL,
  tutor_name text NOT NULL,
  tutor_headline text NOT NULL,
  level_code text NOT NULL CHECK (level_code IN ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10')),
  subject_label text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('Online', 'Offline')),
  timing_slot_label text NOT NULL,
  plan text NOT NULL,
  location_note text NOT NULL DEFAULT '',
  parent_notes text,
  fee_estimate_inr integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tutor_bookings_kid
  ON public.tutor_bookings (kid_id, status, created_at DESC);

ALTER TABLE public.tutor_bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow read access to tutor_bookings" ON public.tutor_bookings;
CREATE POLICY "Allow read access to tutor_bookings"
  ON public.tutor_bookings
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert/update/delete access to tutor_bookings" ON public.tutor_bookings;
CREATE POLICY "Allow insert/update/delete access to tutor_bookings"
  ON public.tutor_bookings
  FOR ALL
  USING (true)
  WITH CHECK (true);
