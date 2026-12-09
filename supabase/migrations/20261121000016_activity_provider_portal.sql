-- ============================================================================
-- Migration: 20261121000016_activity_provider_portal.sql
-- Purpose:
--   1. Creates `public.activity_provider_accounts` for separate Activity Owner /
--      Provider Sign-Up & Login (Email + OTP on sign-up + Blowfish-encrypted
--      password + SHA-256 session tokens + e-commerce structured address).
--   2. Upgrades `public.activities` to link 1-to-1 with provider accounts via
--      `provider_key` / `provider_account_id` and store booking availability:
--      `total_seats`, `available_slots` (JSONB), `booking_enabled`,
--      `trial_available`, `delivery_format`, and `is_active`.
--   3. Creates `public.activity_bookings` storing parent & kid slot bookings,
--      seats booked, preferred calendar date, fee estimate, and status.
--   4. Locks down `public.activity_provider_accounts` with deny-all RLS and
--      exposes session-verified SECURITY DEFINER RPCs for registration, login,
--      profile publishing, booking creation with atomic seat-capacity checks,
--      provider dashboard booking reads/updates, and sign-out.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. ACTIVITY PROVIDER ACCOUNTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.activity_provider_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_key text UNIQUE NOT NULL,
  owner_name text NOT NULL CHECK (char_length(trim(owner_name)) > 0),
  business_name text NOT NULL CHECK (char_length(trim(business_name)) > 0),
  email text UNIQUE NOT NULL,
  phone text,
  encrypted_password text NOT NULL,
  email_verified boolean NOT NULL DEFAULT true,
  session_token_hash text,
  session_expires_at timestamptz,
  address_line1 text,
  address_line2 text,
  landmark text,
  area text,
  pincode text,
  city text DEFAULT 'Mumbai',
  state text DEFAULT 'Maharashtra',
  profile_completed boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_provider_accounts_email_lower
  ON public.activity_provider_accounts (lower(email));

CREATE INDEX IF NOT EXISTS idx_activity_provider_accounts_session_hash
  ON public.activity_provider_accounts (session_token_hash)
  WHERE session_token_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.encrypt_activity_provider_password_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NEW.encrypted_password IS NOT NULL
     AND NEW.encrypted_password NOT LIKE '$2a$%'
     AND NEW.encrypted_password NOT LIKE '$2b$%' THEN
    NEW.encrypted_password := crypt(NEW.encrypted_password, gen_salt('bf', 10));
  END IF;
  NEW.email := lower(trim(NEW.email));
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_encrypt_activity_provider_password
  ON public.activity_provider_accounts;
CREATE TRIGGER trg_encrypt_activity_provider_password
BEFORE INSERT OR UPDATE OF encrypted_password ON public.activity_provider_accounts
FOR EACH ROW EXECUTE FUNCTION public.encrypt_activity_provider_password_trigger();

-- ============================================================================
-- 2. UPGRADE `public.activities` WITH PROVIDER LINK, SEATS & SLOT AVAILABILITY
-- ============================================================================
ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS provider_key text UNIQUE,
  ADD COLUMN IF NOT EXISTS provider_account_id uuid
    REFERENCES public.activity_provider_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS total_seats integer NOT NULL DEFAULT 12
    CHECK (total_seats >= 1 AND total_seats <= 200),
  ADD COLUMN IF NOT EXISTS available_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS booking_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS trial_available boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS delivery_format text NOT NULL DEFAULT 'In-Person Studio'
    CHECK (delivery_format IN ('In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid')),
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_activities_provider_key
  ON public.activities (provider_key)
  WHERE provider_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activities_provider_account_id
  ON public.activities (provider_account_id)
  WHERE provider_account_id IS NOT NULL;

-- ============================================================================
-- 3. ACTIVITY BOOKINGS TABLE (PARENT -> ACTIVITY PROVIDER)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.activity_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_key text UNIQUE NOT NULL,
  activity_id text NOT NULL,
  provider_key text NOT NULL,
  provider_account_id uuid
    REFERENCES public.activity_provider_accounts(id) ON DELETE SET NULL,
  provider_name text NOT NULL,
  offering_title text NOT NULL,
  category_name text NOT NULL,
  section text NOT NULL CHECK (section IN ('Class', 'Workshop')),
  kid_id text NOT NULL,
  kid_name text NOT NULL,
  kid_age integer,
  parent_id text,
  parent_name text,
  parent_email text,
  parent_phone text,
  slot_id text NOT NULL,
  timing_slot_label text NOT NULL,
  booked_date date,
  seats_booked integer NOT NULL DEFAULT 1 CHECK (seats_booked >= 1 AND seats_booked <= 10),
  booking_type text NOT NULL DEFAULT 'Trial Session'
    CHECK (booking_type IN (
      'Trial Session',
      'Single Session',
      'Monthly Enrollment',
      'Workshop Seat'
    )),
  fee_estimate_inr integer NOT NULL DEFAULT 0 CHECK (fee_estimate_inr >= 0),
  location_note text NOT NULL DEFAULT '',
  parent_notes text,
  status text NOT NULL DEFAULT 'Confirmed'
    CHECK (status IN ('Confirmed', 'Cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_bookings_provider_key
  ON public.activity_bookings (provider_key, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_bookings_activity_slot
  ON public.activity_bookings (activity_id, slot_id, status);

CREATE INDEX IF NOT EXISTS idx_activity_bookings_kid_id
  ON public.activity_bookings (kid_id, created_at DESC);

-- ============================================================================
-- 4. ROW LEVEL SECURITY
-- ============================================================================
ALTER TABLE public.activity_provider_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny direct access to activity_provider_accounts"
  ON public.activity_provider_accounts;
CREATE POLICY "Deny direct access to activity_provider_accounts"
  ON public.activity_provider_accounts
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

ALTER TABLE public.activity_bookings ENABLE ROW LEVEL SECURITY;

-- Parents & client helpers create/read bookings via RPCs or kid_id queries;
-- provider accounts access bookings exclusively via session-verified RPCs.
DROP POLICY IF EXISTS "Allow read of activity_bookings" ON public.activity_bookings;
CREATE POLICY "Allow read of activity_bookings"
  ON public.activity_bookings
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert of activity_bookings" ON public.activity_bookings;
CREATE POLICY "Allow insert of activity_bookings"
  ON public.activity_bookings
  FOR INSERT
  WITH CHECK (true);

-- ============================================================================
-- 5. RPC: REGISTER NEW ACTIVITY PROVIDER ACCOUNT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.register_activity_provider_account(
  p_owner_name text,
  p_business_name text,
  p_email text,
  p_password text,
  p_phone text DEFAULT NULL
)
RETURNS TABLE (
  account_id uuid,
  provider_key text,
  owner_name text,
  business_name text,
  email text,
  phone text,
  profile_completed boolean,
  session_token text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_owner text := trim(coalesce(p_owner_name, ''));
  v_clean_biz text := trim(coalesce(p_business_name, ''));
  v_clean_pass text := trim(coalesce(p_password, ''));
  v_slug text;
  v_provider_key text;
  v_raw_token text;
  v_token_hash text;
  v_acct public.activity_provider_accounts%ROWTYPE;
BEGIN
  IF v_clean_owner = '' THEN
    RAISE EXCEPTION 'Owner name is required.';
  END IF;
  IF v_clean_biz = '' THEN
    v_clean_biz := v_clean_owner || ' Activity Studio';
  END IF;
  IF v_clean_email = '' OR position('@' IN v_clean_email) = 0 THEN
    RAISE EXCEPTION 'A valid email address is required.';
  END IF;
  IF char_length(v_clean_pass) < 6 THEN
    RAISE EXCEPTION 'Password must be at least 6 characters.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.activity_provider_accounts a
    WHERE lower(a.email) = v_clean_email
  ) THEN
    RAISE EXCEPTION 'An activity provider account with this email already exists. Please log in instead.';
  END IF;

  v_slug := regexp_replace(lower(v_clean_biz), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(BOTH '-' FROM v_slug);
  IF v_slug = '' THEN v_slug := 'studio'; END IF;
  v_provider_key := 'act-owner-' || left(v_slug, 28) || '-' || substr(encode(gen_random_bytes(3), 'hex'), 1, 6);

  v_raw_token := encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');

  INSERT INTO public.activity_provider_accounts (
    provider_key,
    owner_name,
    business_name,
    email,
    phone,
    encrypted_password,
    email_verified,
    session_token_hash,
    session_expires_at,
    profile_completed
  )
  VALUES (
    v_provider_key,
    v_clean_owner,
    v_clean_biz,
    v_clean_email,
    NULLIF(trim(coalesce(p_phone, '')), ''),
    v_clean_pass,
    true,
    v_token_hash,
    now() + interval '7 days',
    false
  )
  RETURNING * INTO v_acct;

  -- Seed initial draft listing in `public.activities` linked 1-to-1
  INSERT INTO public.activities (
    provider_key,
    provider_account_id,
    section,
    category,
    category_name,
    thumbnail_file,
    image_status,
    provider_name,
    offering_title,
    specialities,
    area,
    pincode,
    pincode_source,
    city,
    phone,
    age_min,
    age_max,
    price_min_inr,
    price_max_inr,
    price_unit,
    schedule,
    source_name,
    verification_status,
    total_seats,
    available_slots,
    booking_enabled,
    trial_available,
    delivery_format,
    is_active
  )
  VALUES (
    v_acct.provider_key,
    v_acct.id,
    'Class',
    'art-drawing',
    'Art & Drawing',
    'category-thumbnails/art-drawing.png',
    'provider_portal',
    v_acct.business_name,
    'Creative Kids Studio Batch',
    'hands-on learning; small group batches',
    'Andheri West',
    '400053',
    'provider_portal',
    'Mumbai',
    v_acct.phone,
    5,
    14,
    2500,
    3500,
    'per_month',
    'Sat, Sun · 10:00 – 11:30 AM',
    'GharShala Activity Provider Portal',
    'provider_registered',
    12,
    jsonb_build_array(
      jsonb_build_object(
        'id', v_acct.provider_key || '-slot-1',
        'label', 'Sat, Sun · 10:00 – 11:30 AM',
        'days', 'Sat, Sun',
        'timeRange', '10:00 – 11:30 AM',
        'seatCapacity', 12
      )
    ),
    true,
    true,
    'In-Person Studio',
    true
  )
  ON CONFLICT (provider_key) DO NOTHING;

  RETURN QUERY
  SELECT
    v_acct.id,
    v_acct.provider_key,
    v_acct.owner_name,
    v_acct.business_name,
    v_acct.email,
    v_acct.phone,
    v_acct.profile_completed,
    v_raw_token;
END;
$$;

-- ============================================================================
-- 6. RPC: VERIFY EXISTING ACTIVITY PROVIDER LOGIN (EMAIL + PASSWORD)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.verify_activity_provider_login(
  p_email text,
  p_password text
)
RETURNS TABLE (
  account_id uuid,
  provider_key text,
  owner_name text,
  business_name text,
  email text,
  phone text,
  profile_completed boolean,
  session_token text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_acct public.activity_provider_accounts%ROWTYPE;
  v_raw_token text;
  v_token_hash text;
BEGIN
  SELECT * INTO v_acct
  FROM public.activity_provider_accounts
  WHERE lower(email) = v_clean_email
    AND is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'No activity provider account found for this email.';
  END IF;

  IF crypt(coalesce(p_password, ''), v_acct.encrypted_password) <> v_acct.encrypted_password THEN
    RAISE EXCEPTION 'Incorrect password. Please try again.';
  END IF;

  v_raw_token := encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');

  UPDATE public.activity_provider_accounts
  SET session_token_hash = v_token_hash,
      session_expires_at = now() + interval '7 days',
      updated_at = now()
  WHERE id = v_acct.id;

  RETURN QUERY
  SELECT
    v_acct.id,
    v_acct.provider_key,
    v_acct.owner_name,
    v_acct.business_name,
    v_acct.email,
    v_acct.phone,
    v_acct.profile_completed,
    v_raw_token;
END;
$$;

-- ============================================================================
-- 7. RPC: UPDATE ACTIVITY PROVIDER ACCOUNT & PUBLISH LISTING
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_activity_provider_account_and_listing(
  p_session_token text,
  p_owner_name text,
  p_business_name text,
  p_section text,
  p_category text,
  p_category_name text,
  p_offering_title text,
  p_specialities text,
  p_address_line1 text,
  p_address_line2 text,
  p_landmark text,
  p_area text,
  p_pincode text,
  p_city text,
  p_state text,
  p_full_address text,
  p_phone text,
  p_phone_alt text,
  p_website text,
  p_instagram text,
  p_age_min integer,
  p_age_max integer,
  p_price_min_inr integer,
  p_price_max_inr integer,
  p_price_unit text,
  p_price_note text,
  p_schedule text,
  p_total_seats integer,
  p_available_slots jsonb,
  p_booking_enabled boolean,
  p_trial_available boolean,
  p_delivery_format text,
  p_is_active boolean
)
RETURNS public.activities
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text;
  v_acct public.activity_provider_accounts%ROWTYPE;
  v_saved public.activities%ROWTYPE;
  v_thumb text;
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

  IF p_section NOT IN ('Class', 'Workshop') THEN
    RAISE EXCEPTION 'Section must be Class or Workshop.';
  END IF;

  v_thumb := 'category-thumbnails/' || coalesce(NULLIF(trim(p_category), ''), 'art-drawing') || '.png';

  UPDATE public.activity_provider_accounts
  SET
    owner_name = COALESCE(NULLIF(trim(p_owner_name), ''), owner_name),
    business_name = COALESCE(NULLIF(trim(p_business_name), ''), business_name),
    phone = NULLIF(trim(coalesce(p_phone, '')), ''),
    address_line1 = NULLIF(left(trim(coalesce(p_address_line1, '')), 200), ''),
    address_line2 = NULLIF(left(trim(coalesce(p_address_line2, '')), 200), ''),
    landmark = NULLIF(left(trim(coalesce(p_landmark, '')), 160), ''),
    area = NULLIF(left(trim(coalesce(p_area, '')), 120), ''),
    pincode = NULLIF(regexp_replace(coalesce(p_pincode, ''), '[^0-9]', '', 'g'), ''),
    city = COALESCE(NULLIF(left(trim(coalesce(p_city, '')), 100), ''), 'Mumbai'),
    state = COALESCE(NULLIF(left(trim(coalesce(p_state, '')), 100), ''), 'Maharashtra'),
    profile_completed = true,
    updated_at = now()
  WHERE id = v_acct.id;

  INSERT INTO public.activities (
    provider_key,
    provider_account_id,
    section,
    category,
    category_name,
    thumbnail_file,
    image_status,
    provider_name,
    offering_title,
    specialities,
    area,
    pincode,
    pincode_source,
    city,
    address,
    phone,
    phone_alt,
    website,
    instagram,
    age_min,
    age_max,
    price_min_inr,
    price_max_inr,
    price_unit,
    price_note,
    schedule,
    source_name,
    verification_status,
    total_seats,
    available_slots,
    booking_enabled,
    trial_available,
    delivery_format,
    is_active,
    updated_at
  )
  VALUES (
    v_acct.provider_key,
    v_acct.id,
    p_section,
    trim(p_category),
    trim(p_category_name),
    v_thumb,
    'provider_portal',
    trim(p_business_name),
    trim(p_offering_title),
    trim(coalesce(p_specialities, '')),
    COALESCE(NULLIF(trim(p_area), ''), 'Mumbai'),
    COALESCE(NULLIF(regexp_replace(coalesce(p_pincode, ''), '[^0-9]', '', 'g'), ''), '400053'),
    'provider_portal',
    COALESCE(NULLIF(trim(p_city), ''), 'Mumbai'),
    NULLIF(trim(coalesce(p_full_address, '')), ''),
    NULLIF(trim(coalesce(p_phone, '')), ''),
    NULLIF(trim(coalesce(p_phone_alt, '')), ''),
    NULLIF(trim(coalesce(p_website, '')), ''),
    NULLIF(trim(coalesce(p_instagram, '')), ''),
    p_age_min,
    p_age_max,
    p_price_min_inr,
    p_price_max_inr,
    COALESCE(NULLIF(trim(p_price_unit), ''), 'per_month'),
    NULLIF(trim(coalesce(p_price_note, '')), ''),
    NULLIF(trim(coalesce(p_schedule, '')), ''),
    'GharShala Activity Provider Portal',
    'provider_verified',
    GREATEST(1, LEAST(200, COALESCE(p_total_seats, 12))),
    COALESCE(p_available_slots, '[]'::jsonb),
    COALESCE(p_booking_enabled, true),
    COALESCE(p_trial_available, true),
    CASE
      WHEN p_delivery_format IN ('In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid')
      THEN p_delivery_format
      ELSE 'In-Person Studio'
    END,
    COALESCE(p_is_active, true),
    now()
  )
  ON CONFLICT (provider_key) DO UPDATE SET
    section = EXCLUDED.section,
    category = EXCLUDED.category,
    category_name = EXCLUDED.category_name,
    thumbnail_file = EXCLUDED.thumbnail_file,
    provider_name = EXCLUDED.provider_name,
    offering_title = EXCLUDED.offering_title,
    specialities = EXCLUDED.specialities,
    area = EXCLUDED.area,
    pincode = EXCLUDED.pincode,
    city = EXCLUDED.city,
    address = EXCLUDED.address,
    phone = EXCLUDED.phone,
    phone_alt = EXCLUDED.phone_alt,
    website = EXCLUDED.website,
    instagram = EXCLUDED.instagram,
    age_min = EXCLUDED.age_min,
    age_max = EXCLUDED.age_max,
    price_min_inr = EXCLUDED.price_min_inr,
    price_max_inr = EXCLUDED.price_max_inr,
    price_unit = EXCLUDED.price_unit,
    price_note = EXCLUDED.price_note,
    schedule = EXCLUDED.schedule,
    total_seats = EXCLUDED.total_seats,
    available_slots = EXCLUDED.available_slots,
    booking_enabled = EXCLUDED.booking_enabled,
    trial_available = EXCLUDED.trial_available,
    delivery_format = EXCLUDED.delivery_format,
    is_active = EXCLUDED.is_active,
    updated_at = now()
  RETURNING * INTO v_saved;

  RETURN v_saved;
END;
$$;

-- ============================================================================
-- 8. RPC: FETCH PROVIDER ADDRESS FOR SESSION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fetch_activity_provider_address_for_session(
  p_session_token text
)
RETURNS TABLE (
  address_line1 text,
  address_line2 text,
  landmark text,
  area text,
  pincode text,
  city text,
  state text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_token_hash text;
  v_acct public.activity_provider_accounts%ROWTYPE;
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
    RAISE EXCEPTION 'Provider session expired or invalid.';
  END IF;

  RETURN QUERY
  SELECT
    v_acct.address_line1,
    v_acct.address_line2,
    v_acct.landmark,
    v_acct.area,
    v_acct.pincode,
    v_acct.city,
    v_acct.state;
END;
$$;

-- ============================================================================
-- 9. RPC: CREATE ACTIVITY BOOKING WITH ATOMIC SEAT CAPACITY CHECK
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
  PERFORM pg_advisory_xact_lock(hashtext(p_activity_id || '::' || p_slot_id));

  SELECT COALESCE(SUM(seats_booked), 0) INTO v_taken
  FROM public.activity_bookings
  WHERE activity_id = p_activity_id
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

  RETURN v_saved;
END;
$$;

-- ============================================================================
-- 10. RPC: FETCH BOOKINGS FOR AUTHENTICATED ACTIVITY PROVIDER SESSION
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
  ORDER BY b.created_at DESC;
END;
$$;

-- ============================================================================
-- 11. RPC: UPDATE ACTIVITY BOOKING STATUS (OWNERSHIP-VERIFIED)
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
  v_updated integer;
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
    AND (provider_key = v_acct.provider_key OR provider_account_id = v_acct.id);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- ============================================================================
-- 12. RPC: SIGN OUT ACTIVITY PROVIDER SESSION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sign_out_activity_provider_session(
  p_session_token text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text;
BEGIN
  IF p_session_token IS NULL OR trim(p_session_token) = '' THEN
    RETURN;
  END IF;
  v_token_hash := encode(digest(p_session_token, 'sha256'), 'hex');
  UPDATE public.activity_provider_accounts
  SET session_token_hash = NULL,
      session_expires_at = NULL,
      updated_at = now()
  WHERE session_token_hash = v_token_hash;
END;
$$;

-- Grants
GRANT EXECUTE ON FUNCTION public.register_activity_provider_account(text, text, text, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_activity_provider_login(text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_activity_provider_account_and_listing(
  text, text, text, text, text, text, text, text, text, text, text, text, text,
  text, text, text, text, text, text, text, integer, integer, integer, integer,
  text, text, text, integer, jsonb, boolean, boolean, text, boolean
) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fetch_activity_provider_address_for_session(text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_activity_booking_with_seats(
  text, text, text, text, text, text, text, text, text, integer, text, text,
  text, text, text, text, date, integer, text, integer, text, text, integer
) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fetch_activity_bookings_for_provider_session(text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_activity_booking_status_for_provider_session(text, text, text)
  TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sign_out_activity_provider_session(text)
  TO anon, authenticated, service_role;
