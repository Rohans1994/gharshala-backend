-- ============================================================================
-- Migration: 20261122000017_activity_seat_sync.sql
-- Purpose:
--   1. Adds `seats_booked` and `remaining_seats` tracking columns on
--      `public.activities` so database rows reflect live remaining seat counts
--      whenever parents book or providers cancel/re-confirm a slot.
--   2. Adds `sync_activity_seat_counts()` helper that recalculates confirmed
--      booked seats per slot in `public.activity_bookings` and updates
--      `public.activities.seats_booked`, `remaining_seats`, and per-slot
--      `seatsBooked` / `remainingSeats` inside `available_slots` JSONB
--      (preserving each slot's original `seatCapacity`).
--   3. Updates `create_activity_booking_with_seats`,
--      `update_activity_booking_status_for_provider_session`, and
--      `fetch_activity_bookings_for_provider_session` so seat counts stay
--      atomically synchronized and all matching provider bookings surface
--      immediately on the Activity Provider Dashboard.
-- ============================================================================

ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS seats_booked integer NOT NULL DEFAULT 0
    CHECK (seats_booked >= 0),
  ADD COLUMN IF NOT EXISTS remaining_seats integer;

-- Initialize remaining_seats for existing rows
UPDATE public.activities a
SET
  seats_booked = COALESCE((
    SELECT SUM(b.seats_booked)::integer
    FROM public.activity_bookings b
    WHERE (b.activity_id = a.id::text OR (a.provider_key IS NOT NULL AND b.provider_key = a.provider_key))
      AND b.status = 'Confirmed'
  ), 0),
  remaining_seats = GREATEST(
    0,
    COALESCE((
      SELECT SUM(GREATEST(1, COALESCE((elem->>'seatCapacity')::integer, a.total_seats, 12)))::integer
      FROM jsonb_array_elements(COALESCE(a.available_slots, '[]'::jsonb)) elem
    ), a.total_seats, 12)
    - COALESCE((
      SELECT SUM(b.seats_booked)::integer
      FROM public.activity_bookings b
      WHERE (b.activity_id = a.id::text OR (a.provider_key IS NOT NULL AND b.provider_key = a.provider_key))
        AND b.status = 'Confirmed'
    ), 0)
  );

-- ============================================================================
-- HELPER: ATOMIC SEAT RECALCULATION ON `public.activities`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sync_activity_seat_counts(
  p_activity_id text,
  p_provider_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_act public.activities%ROWTYPE;
  v_total_booked integer := 0;
  v_total_capacity integer := 0;
  v_updated_slots jsonb := '[]'::jsonb;
  v_slot jsonb;
  v_slot_id text;
  v_slot_cap integer;
  v_slot_booked integer;
BEGIN
  SELECT * INTO v_act
  FROM public.activities
  WHERE id::text = p_activity_id
     OR (p_provider_key IS NOT NULL AND provider_key = p_provider_key)
  LIMIT 1;

  IF v_act.id IS NULL THEN
    RETURN;
  END IF;

  IF jsonb_typeof(v_act.available_slots) = 'array'
     AND jsonb_array_length(v_act.available_slots) > 0 THEN
    FOR v_slot IN SELECT * FROM jsonb_array_elements(v_act.available_slots)
    LOOP
      v_slot_id := COALESCE(v_slot->>'id', '');
      v_slot_cap := GREATEST(1, COALESCE((v_slot->>'seatCapacity')::integer, v_act.total_seats, 12));

      SELECT COALESCE(SUM(b.seats_booked), 0)::integer INTO v_slot_booked
      FROM public.activity_bookings b
      WHERE (b.activity_id = v_act.id::text OR (v_act.provider_key IS NOT NULL AND b.provider_key = v_act.provider_key))
        AND b.slot_id = v_slot_id
        AND b.status = 'Confirmed';

      v_total_capacity := v_total_capacity + v_slot_cap;
      v_total_booked := v_total_booked + v_slot_booked;

      v_updated_slots := v_updated_slots || jsonb_build_array(
        v_slot
        || jsonb_build_object(
          'seatsBooked', v_slot_booked,
          'remainingSeats', GREATEST(0, v_slot_cap - v_slot_booked)
        )
      );
    END LOOP;
  ELSE
    v_total_capacity := GREATEST(1, COALESCE(v_act.total_seats, 12));
    SELECT COALESCE(SUM(b.seats_booked), 0)::integer INTO v_total_booked
    FROM public.activity_bookings b
    WHERE (b.activity_id = v_act.id::text OR (v_act.provider_key IS NOT NULL AND b.provider_key = v_act.provider_key))
      AND b.status = 'Confirmed';
    v_updated_slots := COALESCE(v_act.available_slots, '[]'::jsonb);
  END IF;

  UPDATE public.activities
  SET
    available_slots = v_updated_slots,
    seats_booked = v_total_booked,
    remaining_seats = GREATEST(0, v_total_capacity - v_total_booked),
    updated_at = now()
  WHERE id = v_act.id;
END;
$$;

-- ============================================================================
-- UPDATE RPC: CREATE ACTIVITY BOOKING WITH ATOMIC SEAT DECREMENT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_activity_booking_with_seats(
  p_booking_key text,
  p_activity_id text,
  p_provider_key text,
  p_provider_name text,
  p_offering_title text,
  p_category_name text,
  p_section text,
  p_kid_id text,
  p_kid_name text,
  p_kid_age integer,
  p_parent_id text,
  p_parent_name text,
  p_parent_email text,
  p_parent_phone text,
  p_slot_id text,
  p_timing_slot_label text,
  p_booked_date date,
  p_seats_booked integer,
  p_booking_type text,
  p_fee_estimate_inr integer,
  p_location_note text,
  p_parent_notes text DEFAULT NULL,
  p_slot_capacity integer DEFAULT 12
)
RETURNS public.activity_bookings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_capacity integer := GREATEST(1, COALESCE(p_slot_capacity, 12));
  v_seats integer := GREATEST(1, LEAST(10, COALESCE(p_seats_booked, 1)));
  v_taken integer := 0;
  v_provider_account_id uuid;
  v_saved public.activity_bookings%ROWTYPE;
BEGIN
  -- Serialize seat checks per activity+slot via advisory xact lock
  PERFORM pg_advisory_xact_lock(hashtext(COALESCE(p_provider_key, p_activity_id) || '::' || p_slot_id));

  SELECT COALESCE(SUM(seats_booked), 0) INTO v_taken
  FROM public.activity_bookings
  WHERE (activity_id = p_activity_id OR provider_key = p_provider_key)
    AND slot_id = p_slot_id
    AND status = 'Confirmed';

  IF (v_taken + v_seats) > v_capacity THEN
    RAISE EXCEPTION 'Only % seat(s) remaining in this slot. Please select another timing slot or fewer seats.',
      GREATEST(0, v_capacity - v_taken);
  END IF;

  SELECT id INTO v_provider_account_id
  FROM public.activity_provider_accounts
  WHERE provider_key = p_provider_key
  LIMIT 1;

  INSERT INTO public.activity_bookings (
    booking_key,
    activity_id,
    provider_key,
    provider_account_id,
    provider_name,
    offering_title,
    category_name,
    section,
    kid_id,
    kid_name,
    kid_age,
    parent_id,
    parent_name,
    parent_email,
    parent_phone,
    slot_id,
    timing_slot_label,
    booked_date,
    seats_booked,
    booking_type,
    fee_estimate_inr,
    location_note,
    parent_notes,
    status
  )
  VALUES (
    p_booking_key,
    p_activity_id,
    p_provider_key,
    v_provider_account_id,
    p_provider_name,
    p_offering_title,
    p_category_name,
    CASE WHEN p_section = 'Workshop' THEN 'Workshop' ELSE 'Class' END,
    p_kid_id,
    p_kid_name,
    p_kid_age,
    NULLIF(trim(coalesce(p_parent_id, '')), ''),
    NULLIF(trim(coalesce(p_parent_name, '')), ''),
    NULLIF(trim(coalesce(p_parent_email, '')), ''),
    NULLIF(trim(coalesce(p_parent_phone, '')), ''),
    p_slot_id,
    p_timing_slot_label,
    p_booked_date,
    v_seats,
    CASE
      WHEN p_booking_type IN ('Trial Session', 'Single Session', 'Monthly Enrollment', 'Workshop Seat')
      THEN p_booking_type
      ELSE 'Trial Session'
    END,
    GREATEST(0, COALESCE(p_fee_estimate_inr, 0)),
    coalesce(p_location_note, ''),
    NULLIF(trim(coalesce(p_parent_notes, '')), ''),
    'Confirmed'
  )
  RETURNING * INTO v_saved;

  -- Keep `public.activities` remaining_seats & per-slot remainingSeats synced
  PERFORM public.sync_activity_seat_counts(p_activity_id, p_provider_key);

  RETURN v_saved;
END;
$$;

-- ============================================================================
-- UPDATE RPC: FETCH PROVIDER BOOKINGS (MATCHING PROVIDER KEY, ACCOUNT, OR LISTING ID)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fetch_activity_bookings_for_provider_session(
  p_session_token text
)
RETURNS TABLE (
  id uuid,
  booking_key text,
  activity_id text,
  provider_key text,
  provider_name text,
  offering_title text,
  category_name text,
  section text,
  kid_id text,
  kid_name text,
  kid_age integer,
  parent_id text,
  parent_name text,
  parent_email text,
  parent_phone text,
  slot_id text,
  timing_slot_label text,
  booked_date date,
  seats_booked integer,
  booking_type text,
  fee_estimate_inr integer,
  location_note text,
  parent_notes text,
  status text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_token_hash text;
  v_acct public.activity_provider_accounts%ROWTYPE;
  v_activity_id_text text;
BEGIN
  IF p_session_token IS NULL OR trim(p_session_token) = '' THEN
    RAISE EXCEPTION 'Unauthorized: missing provider session token.';
  END IF;

  v_token_hash := encode(digest(p_session_token, 'sha256'), 'hex');
  SELECT * INTO v_acct
  FROM public.activity_provider_accounts
  WHERE session_token_hash = v_token_hash
    AND session_expires_at > now()
    AND is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Provider session expired or invalid. Please log in again.';
  END IF;

  SELECT a.id::text INTO v_activity_id_text
  FROM public.activities a
  WHERE a.provider_key = v_acct.provider_key
     OR a.provider_account_id = v_acct.id
  LIMIT 1;

  RETURN QUERY
  SELECT
    b.id,
    b.booking_key,
    b.activity_id,
    b.provider_key,
    b.provider_name,
    b.offering_title,
    b.category_name,
    b.section,
    b.kid_id,
    b.kid_name,
    b.kid_age,
    b.parent_id,
    COALESCE(b.parent_name, u.full_name) AS parent_name,
    COALESCE(b.parent_email, u.email) AS parent_email,
    COALESCE(b.parent_phone, u.phone) AS parent_phone,
    b.slot_id,
    b.timing_slot_label,
    b.booked_date,
    b.seats_booked,
    b.booking_type,
    b.fee_estimate_inr,
    b.location_note,
    b.parent_notes,
    b.status,
    b.created_at
  FROM public.activity_bookings b
  LEFT JOIN public.users u
    ON b.parent_id ~ '^[0-9a-fA-F-]{36}$' AND u.id = b.parent_id::uuid
  WHERE b.provider_key = v_acct.provider_key
     OR b.provider_account_id = v_acct.id
     OR (v_activity_id_text IS NOT NULL AND b.activity_id = v_activity_id_text)
  ORDER BY b.created_at DESC;
END;
$$;

-- ============================================================================
-- UPDATE RPC: PROVIDER STATUS UPDATE WITH AUTOMATIC SEAT RE-SYNC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_activity_booking_status_for_provider_session(
  p_session_token text,
  p_booking_key text,
  p_status text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text;
  v_acct public.activity_provider_accounts%ROWTYPE;
  v_booking public.activity_bookings%ROWTYPE;
BEGIN
  IF p_session_token IS NULL OR trim(p_session_token) = '' THEN
    RAISE EXCEPTION 'Unauthorized: missing provider session token.';
  END IF;
  IF p_status NOT IN ('Confirmed', 'Cancelled') THEN
    RAISE EXCEPTION 'Invalid booking status.';
  END IF;

  v_token_hash := encode(digest(p_session_token, 'sha256'), 'hex');
  SELECT * INTO v_acct
  FROM public.activity_provider_accounts
  WHERE session_token_hash = v_token_hash
    AND session_expires_at > now()
    AND is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Provider session expired or invalid.';
  END IF;

  UPDATE public.activity_bookings
  SET status = p_status,
      updated_at = now()
  WHERE booking_key = p_booking_key
    AND (provider_key = v_acct.provider_key OR provider_account_id = v_acct.id)
  RETURNING * INTO v_booking;

  IF v_booking.id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM public.sync_activity_seat_counts(v_booking.activity_id, v_booking.provider_key);
  RETURN true;
END;
$$;

-- Least-privilege execution grants
REVOKE ALL ON FUNCTION public.sync_activity_seat_counts(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_activity_seat_counts(text, text) FROM anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_activity_booking_with_seats(
  text, text, text, text, text, text, text, text, text, integer,
  text, text, text, text, text, text, date, integer, text, integer,
  text, text, integer
) TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fetch_activity_bookings_for_provider_session(text)
  TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_activity_booking_status_for_provider_session(text, text, text)
  TO anon, authenticated;
