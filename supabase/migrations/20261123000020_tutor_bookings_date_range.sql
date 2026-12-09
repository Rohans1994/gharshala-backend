-- ============================================================================
-- Migration: 20261123000020_tutor_bookings_date_range.sql
-- Purpose:
--   1. Adds `start_date` (From Date) and `end_date` (To Date) columns to
--      `public.tutor_bookings` so parents select exact start/end booking dates
--      and tutors see bookings ONLY on those booked dates in Tutor Dashboard.
--   2. Enforces `end_date >= start_date` via CHECK constraint and adds a
--      composite index on `(tutor_id, start_date, end_date)`.
--   3. Updates `public.fetch_tutor_bookings_for_session(p_session_token)` to
--      return `start_date` and `end_date` for the Tutor Dashboard calendar.
-- ============================================================================

ALTER TABLE public.tutor_bookings
  ADD COLUMN IF NOT EXISTS start_date date,
  ADD COLUMN IF NOT EXISTS end_date date;

ALTER TABLE public.tutor_bookings
  DROP CONSTRAINT IF EXISTS tutor_bookings_date_range_check;

ALTER TABLE public.tutor_bookings
  ADD CONSTRAINT tutor_bookings_date_range_check
  CHECK (
    start_date IS NULL
    OR end_date IS NULL
    OR end_date >= start_date
  );

CREATE INDEX IF NOT EXISTS idx_tutor_bookings_tutor_dates
  ON public.tutor_bookings (tutor_id, start_date, end_date);

-- ============================================================================
-- Update RPC: fetch_tutor_bookings_for_session
-- (DROP required in PostgreSQL when adding columns to RETURNS TABLE signature)
-- ============================================================================
DROP FUNCTION IF EXISTS public.fetch_tutor_bookings_for_session(text);

CREATE OR REPLACE FUNCTION public.fetch_tutor_bookings_for_session(
  p_session_token text
)
RETURNS TABLE (
  booking_key text,
  kid_id text,
  kid_name text,
  parent_id uuid,
  parent_name text,
  parent_email text,
  parent_phone text,
  tutor_id text,
  tutor_name text,
  tutor_headline text,
  level_code text,
  subject_label text,
  mode text,
  timing_slot_label text,
  plan text,
  location_note text,
  parent_notes text,
  fee_estimate_inr integer,
  status text,
  start_date date,
  end_date date,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_token_hash text := encode(digest(coalesce(p_session_token, ''), 'sha256'), 'hex');
  v_acct public.tutor_accounts;
BEGIN
  SELECT * INTO v_acct
  FROM public.tutor_accounts ta
  WHERE ta.session_token_hash = v_token_hash
    AND ta.session_expires_at > now()
    AND ta.is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Your tutor session has expired. Please sign in again.';
  END IF;

  RETURN QUERY
  SELECT
    tb.booking_key,
    tb.kid_id,
    tb.kid_name,
    tb.parent_id,
    u.full_name AS parent_name,
    u.email AS parent_email,
    u.phone AS parent_phone,
    tb.tutor_id,
    tb.tutor_name,
    tb.tutor_headline,
    tb.level_code,
    tb.subject_label,
    tb.mode,
    tb.timing_slot_label,
    tb.plan,
    tb.location_note,
    tb.parent_notes,
    tb.fee_estimate_inr,
    tb.status,
    tb.start_date,
    tb.end_date,
    tb.created_at
  FROM public.tutor_bookings tb
  LEFT JOIN public.users u ON u.id = tb.parent_id
  WHERE tb.tutor_id = v_acct.tutor_key
  ORDER BY tb.created_at DESC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fetch_tutor_bookings_for_session(text)
  TO anon, authenticated, service_role;
