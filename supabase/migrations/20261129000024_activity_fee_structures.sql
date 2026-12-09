-- ============================================================================
-- Activity provider fee structures (multiple fee options per listing)
--
-- 1. `activity_provider_accounts.fee_structures` (jsonb array) stores the provider's fee
--    options, e.g. [{ "id": "fee-1", "label": "Monthly Enrollment", "amountInr": 3000,
--    "unit": "per_month" }]. Each option is shown to parents as a Booking Type and its
--    amount drives the booking fee estimate.
-- 2. `activity_bookings.booking_type` may now hold a provider-defined fee option label
--    (previously limited to 4 fixed values), so the CHECK constraint and the
--    `create_activity_booking_with_seats` RPC are relaxed accordingly.
-- ============================================================================

ALTER TABLE public.activity_provider_accounts
  ADD COLUMN IF NOT EXISTS fee_structures jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.activity_provider_accounts
  DROP CONSTRAINT IF EXISTS activity_provider_accounts_fee_structures_is_array;
ALTER TABLE public.activity_provider_accounts
  ADD CONSTRAINT activity_provider_accounts_fee_structures_is_array
  CHECK (jsonb_typeof(fee_structures) = 'array');

ALTER TABLE public.activity_bookings
  DROP CONSTRAINT IF EXISTS activity_bookings_booking_type_check;
ALTER TABLE public.activity_bookings
  ADD CONSTRAINT activity_bookings_booking_type_check
  CHECK (char_length(trim(booking_type)) BETWEEN 1 AND 80);

-- Same as migration 000018, except `booking_type` accepts any non-empty label (max 80 chars).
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
  v_acct public.activity_provider_accounts%ROWTYPE;
  v_resolved_provider_key text;
  v_saved public.activity_bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_acct
  FROM public.activity_provider_accounts
  WHERE provider_key = p_provider_key
     OR id::text = p_activity_id
     OR (migrated_activity_id IS NOT NULL AND migrated_activity_id::text = p_activity_id)
  LIMIT 1;

  v_resolved_provider_key := COALESCE(v_acct.provider_key, p_provider_key);

  -- Serialize seat checks per provider+slot via advisory xact lock
  PERFORM pg_advisory_xact_lock(hashtext(COALESCE(v_resolved_provider_key, p_activity_id) || '::' || p_slot_id));

  SELECT COALESCE(SUM(b.seats_booked), 0) INTO v_taken
  FROM public.activity_bookings b
  WHERE (
      b.activity_id = p_activity_id
      OR b.provider_key = v_resolved_provider_key
      OR (v_acct.id IS NOT NULL AND b.provider_account_id = v_acct.id)
      OR (v_acct.id IS NOT NULL AND b.activity_id = v_acct.id::text)
      OR (v_acct.migrated_activity_id IS NOT NULL AND b.activity_id = v_acct.migrated_activity_id::text)
    )
    AND b.slot_id = p_slot_id
    AND b.status = 'Confirmed';

  IF (v_taken + v_seats) > v_capacity THEN
    RAISE EXCEPTION 'Only % seat(s) remaining in this slot. Please select another timing slot or fewer seats.',
      GREATEST(0, v_capacity - v_taken);
  END IF;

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
    COALESCE(v_acct.id::text, p_activity_id),
    v_resolved_provider_key,
    v_acct.id,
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
    COALESCE(NULLIF(left(trim(coalesce(p_booking_type, '')), 80), ''), 'Trial Session'),
    GREATEST(0, COALESCE(p_fee_estimate_inr, 0)),
    coalesce(p_location_note, ''),
    NULLIF(trim(coalesce(p_parent_notes, '')), ''),
    'Confirmed'
  )
  RETURNING * INTO v_saved;

  -- Synchronize remaining_seats & per-slot remainingSeats on `public.activity_provider_accounts`
  PERFORM public.sync_activity_seat_counts(COALESCE(v_acct.id::text, p_activity_id), v_resolved_provider_key);

  RETURN v_saved;
END;
$$;
