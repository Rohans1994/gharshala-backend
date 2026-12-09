-- ============================================================================
-- Migration: 20261122000018_consolidate_activities_into_provider_accounts.sql
-- Purpose:
--   1. Consolidates all Mumbai activity listings from `public.activities` into
--      `public.activity_provider_accounts` so `public.activity_provider_accounts`
--      is the single source of truth for both existing directory activities and
--      all new activities created via the Activity Provider Portal.
--   2. Preserves strict deny-all RLS on `public.activity_provider_accounts`
--      (protecting `encrypted_password`, `session_token_hash`, `session_expires_at`,
--      and private owner `email`) while exposing safe public-column SECURITY DEFINER
--      RPCs (`fetch_public_activity_providers` and `fetch_public_activity_provider_by_key`)
--      so the Parent Dashboard fetches all activities directly from
--      `public.activity_provider_accounts`.
--   3. Updates registration, login, profile publishing, booking creation, seat
--      synchronization, and provider booking reads/updates to read & write
--      `public.activity_provider_accounts` directly (no longer writing to or
--      reading from `public.activities`).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. UPGRADE `public.activity_provider_accounts` WITH ALL ACTIVITY LISTING FIELDS
-- ============================================================================

-- Allow migrated/unclaimed directory listings to exist without login credentials
-- until an owner registers/claims an account (verify_activity_provider_login
-- strictly rejects rows with account_claimed = false or NULL credentials).
ALTER TABLE public.activity_provider_accounts
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN encrypted_password DROP NOT NULL;

ALTER TABLE public.activity_provider_accounts
  ADD COLUMN IF NOT EXISTS account_claimed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS migrated_activity_id uuid UNIQUE,
  ADD COLUMN IF NOT EXISTS section text NOT NULL DEFAULT 'Class'
    CHECK (section IN ('Class', 'Workshop')),
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'art-drawing',
  ADD COLUMN IF NOT EXISTS category_name text NOT NULL DEFAULT 'Art & Drawing',
  ADD COLUMN IF NOT EXISTS thumbnail_file text NOT NULL DEFAULT 'category-thumbnails/art-drawing.png',
  ADD COLUMN IF NOT EXISTS image_status text NOT NULL DEFAULT 'none - request photo from provider',
  ADD COLUMN IF NOT EXISTS offering_title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS specialities text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pincode_source text NOT NULL DEFAULT 'listed',
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS phone_alt text,
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS instagram text,
  ADD COLUMN IF NOT EXISTS age_min integer,
  ADD COLUMN IF NOT EXISTS age_max integer,
  ADD COLUMN IF NOT EXISTS price_min_inr integer,
  ADD COLUMN IF NOT EXISTS price_max_inr integer,
  ADD COLUMN IF NOT EXISTS price_unit text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS price_note text,
  ADD COLUMN IF NOT EXISTS schedule text,
  ADD COLUMN IF NOT EXISTS source_name text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS total_seats integer NOT NULL DEFAULT 12
    CHECK (total_seats >= 1 AND total_seats <= 200),
  ADD COLUMN IF NOT EXISTS seats_booked integer NOT NULL DEFAULT 0
    CHECK (seats_booked >= 0),
  ADD COLUMN IF NOT EXISTS remaining_seats integer,
  ADD COLUMN IF NOT EXISTS available_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS booking_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS trial_available boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS delivery_format text NOT NULL DEFAULT 'In-Person Studio'
    CHECK (delivery_format IN ('In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid'));

-- Mark any previously registered provider accounts as claimed
UPDATE public.activity_provider_accounts
SET account_claimed = true
WHERE email IS NOT NULL
  AND encrypted_password IS NOT NULL
  AND account_claimed = false;

-- Ensure case-insensitive unique email only for claimed/non-null emails
DROP INDEX IF EXISTS idx_activity_provider_accounts_email_lower;
CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_provider_accounts_email_lower_unique
  ON public.activity_provider_accounts (lower(email))
  WHERE email IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_activity_provider_accounts_public_listing
  ON public.activity_provider_accounts (is_active, section, category, business_name);

CREATE INDEX IF NOT EXISTS idx_activity_provider_accounts_city_pincode
  ON public.activity_provider_accounts (city, pincode);

CREATE INDEX IF NOT EXISTS idx_activity_provider_accounts_migrated_id
  ON public.activity_provider_accounts (migrated_activity_id)
  WHERE migrated_activity_id IS NOT NULL;

-- Safely handle NULL email / NULL encrypted_password on unclaimed catalog rows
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
  IF NEW.email IS NOT NULL THEN
    NEW.email := lower(trim(NEW.email));
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 2. MIGRATE ALL ROWS FROM `public.activities` -> `public.activity_provider_accounts`
--    (Idempotent: safe to re-run multiple times)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.activities') IS NOT NULL THEN
    -- 2A. Sync offering columns onto any already-registered provider accounts
    --     that previously stored their public listing in `public.activities`.
    UPDATE public.activity_provider_accounts p
    SET
      migrated_activity_id = COALESCE(p.migrated_activity_id, a.id),
      section = CASE WHEN a.section = 'Workshop' THEN 'Workshop' ELSE 'Class' END,
      category = COALESCE(NULLIF(trim(a.category), ''), p.category, 'art-drawing'),
      category_name = COALESCE(NULLIF(trim(a.category_name), ''), p.category_name, 'Art & Drawing'),
      thumbnail_file = COALESCE(NULLIF(trim(a.thumbnail_file), ''), p.thumbnail_file, 'category-thumbnails/art-drawing.png'),
      image_status = COALESCE(NULLIF(trim(a.image_status), ''), p.image_status, 'provider_portal'),
      business_name = COALESCE(NULLIF(trim(p.business_name), ''), NULLIF(trim(a.provider_name), ''), p.owner_name),
      offering_title = COALESCE(NULLIF(trim(a.offering_title), ''), p.offering_title, ''),
      specialities = COALESCE(a.specialities, p.specialities, ''),
      area = COALESCE(NULLIF(trim(p.area), ''), NULLIF(trim(a.area), ''), 'Mumbai'),
      pincode = COALESCE(NULLIF(trim(p.pincode), ''), NULLIF(trim(a.pincode), ''), ''),
      pincode_source = COALESCE(NULLIF(trim(a.pincode_source), ''), p.pincode_source, 'listed'),
      city = COALESCE(NULLIF(trim(p.city), ''), NULLIF(trim(a.city), ''), 'Mumbai'),
      address = COALESCE(NULLIF(trim(a.address), ''), p.address),
      phone = COALESCE(NULLIF(trim(p.phone), ''), NULLIF(trim(a.phone), '')),
      phone_alt = COALESCE(NULLIF(trim(a.phone_alt), ''), p.phone_alt),
      website = COALESCE(NULLIF(trim(a.website), ''), p.website),
      instagram = COALESCE(NULLIF(trim(a.instagram), ''), p.instagram),
      age_min = COALESCE(a.age_min, p.age_min),
      age_max = COALESCE(a.age_max, p.age_max),
      price_min_inr = COALESCE(a.price_min_inr, p.price_min_inr),
      price_max_inr = COALESCE(a.price_max_inr, p.price_max_inr),
      price_unit = COALESCE(NULLIF(trim(a.price_unit), ''), p.price_unit, 'unknown'),
      price_note = COALESCE(NULLIF(trim(a.price_note), ''), p.price_note),
      schedule = COALESCE(NULLIF(trim(a.schedule), ''), p.schedule),
      source_name = COALESCE(NULLIF(trim(a.source_name), ''), p.source_name),
      source_url = COALESCE(NULLIF(trim(a.source_url), ''), p.source_url),
      verification_status = COALESCE(NULLIF(trim(a.verification_status), ''), p.verification_status, 'unverified'),
      total_seats = GREATEST(1, LEAST(200, COALESCE(a.total_seats, p.total_seats, 12))),
      available_slots = CASE
        WHEN jsonb_typeof(a.available_slots) = 'array' AND jsonb_array_length(a.available_slots) > 0
        THEN a.available_slots
        ELSE p.available_slots
      END,
      booking_enabled = COALESCE(a.booking_enabled, p.booking_enabled, true),
      trial_available = COALESCE(a.trial_available, p.trial_available, true),
      delivery_format = CASE
        WHEN a.delivery_format IN ('In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid')
        THEN a.delivery_format
        ELSE p.delivery_format
      END,
      is_active = COALESCE(a.is_active, p.is_active, true),
      updated_at = now()
    FROM public.activities a
    WHERE (a.provider_account_id = p.id OR (a.provider_key IS NOT NULL AND a.provider_key = p.provider_key))
      AND NOT EXISTS (
        SELECT 1
        FROM public.activity_provider_accounts other
        WHERE other.migrated_activity_id = a.id
          AND other.id <> p.id
      );

    -- 2B. Insert all remaining Mumbai catalog activities from `public.activities`
    --     as directory provider accounts in `public.activity_provider_accounts`.
    INSERT INTO public.activity_provider_accounts (
      provider_key,
      owner_name,
      business_name,
      email,
      phone,
      encrypted_password,
      email_verified,
      account_claimed,
      profile_completed,
      migrated_activity_id,
      section,
      category,
      category_name,
      thumbnail_file,
      image_status,
      offering_title,
      specialities,
      area,
      pincode,
      pincode_source,
      city,
      state,
      address,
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
      source_url,
      verification_status,
      total_seats,
      available_slots,
      booking_enabled,
      trial_available,
      delivery_format,
      is_active,
      created_at,
      updated_at
    )
    SELECT
      COALESCE(NULLIF(trim(a.provider_key), ''), 'act-dir-' || replace(a.id::text, '-', '')) AS provider_key,
      COALESCE(NULLIF(trim(a.provider_name), ''), 'Activity Provider') AS owner_name,
      COALESCE(NULLIF(trim(a.provider_name), ''), 'Activity Provider') AS business_name,
      NULL AS email,
      NULLIF(trim(coalesce(a.phone, '')), '') AS phone,
      NULL AS encrypted_password,
      false AS email_verified,
      false AS account_claimed,
      true AS profile_completed,
      a.id AS migrated_activity_id,
      CASE WHEN a.section = 'Workshop' THEN 'Workshop' ELSE 'Class' END AS section,
      COALESCE(NULLIF(trim(a.category), ''), 'art-drawing') AS category,
      COALESCE(NULLIF(trim(a.category_name), ''), 'Art & Drawing') AS category_name,
      COALESCE(NULLIF(trim(a.thumbnail_file), ''), 'category-thumbnails/art-drawing.png') AS thumbnail_file,
      COALESCE(NULLIF(trim(a.image_status), ''), 'none - request photo from provider') AS image_status,
      COALESCE(trim(a.offering_title), '') AS offering_title,
      COALESCE(a.specialities, '') AS specialities,
      COALESCE(NULLIF(trim(a.area), ''), 'Mumbai') AS area,
      COALESCE(trim(a.pincode), '') AS pincode,
      COALESCE(NULLIF(trim(a.pincode_source), ''), 'listed') AS pincode_source,
      COALESCE(NULLIF(trim(a.city), ''), 'Mumbai') AS city,
      'Maharashtra' AS state,
      NULLIF(trim(coalesce(a.address, '')), '') AS address,
      NULLIF(trim(coalesce(a.phone_alt, '')), '') AS phone_alt,
      NULLIF(trim(coalesce(a.website, '')), '') AS website,
      NULLIF(trim(coalesce(a.instagram, '')), '') AS instagram,
      a.age_min,
      a.age_max,
      a.price_min_inr,
      a.price_max_inr,
      COALESCE(NULLIF(trim(a.price_unit), ''), 'unknown') AS price_unit,
      NULLIF(trim(coalesce(a.price_note, '')), '') AS price_note,
      NULLIF(trim(coalesce(a.schedule, '')), '') AS schedule,
      NULLIF(trim(coalesce(a.source_name, '')), '') AS source_name,
      NULLIF(trim(coalesce(a.source_url, '')), '') AS source_url,
      COALESCE(NULLIF(trim(a.verification_status), ''), 'unverified') AS verification_status,
      GREATEST(1, LEAST(200, COALESCE(a.total_seats, 12))) AS total_seats,
      COALESCE(a.available_slots, '[]'::jsonb) AS available_slots,
      COALESCE(a.booking_enabled, true) AS booking_enabled,
      COALESCE(a.trial_available, true) AS trial_available,
      CASE
        WHEN a.delivery_format IN ('In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid')
        THEN a.delivery_format
        ELSE 'In-Person Studio'
      END AS delivery_format,
      COALESCE(a.is_active, true) AS is_active,
      COALESCE(a.created_at, now()) AS created_at,
      COALESCE(a.updated_at, now()) AS updated_at
    FROM public.activities a
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.activity_provider_accounts p
      WHERE p.migrated_activity_id = a.id
         OR (a.provider_account_id IS NOT NULL AND p.id = a.provider_account_id)
         OR (a.provider_key IS NOT NULL AND p.provider_key = a.provider_key)
    )
    ON CONFLICT (migrated_activity_id) DO UPDATE SET
      section = EXCLUDED.section,
      category = EXCLUDED.category,
      category_name = EXCLUDED.category_name,
      thumbnail_file = EXCLUDED.thumbnail_file,
      image_status = EXCLUDED.image_status,
      business_name = EXCLUDED.business_name,
      offering_title = EXCLUDED.offering_title,
      specialities = EXCLUDED.specialities,
      area = EXCLUDED.area,
      pincode = EXCLUDED.pincode,
      pincode_source = EXCLUDED.pincode_source,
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
      source_name = EXCLUDED.source_name,
      source_url = EXCLUDED.source_url,
      verification_status = EXCLUDED.verification_status,
      total_seats = EXCLUDED.total_seats,
      available_slots = EXCLUDED.available_slots,
      booking_enabled = EXCLUDED.booking_enabled,
      trial_available = EXCLUDED.trial_available,
      delivery_format = EXCLUDED.delivery_format,
      is_active = EXCLUDED.is_active,
      updated_at = now();

    -- Mark legacy table as migrated/deprecated without destructively dropping it
    COMMENT ON TABLE public.activities IS
      'DEPRECATED: Migrated into public.activity_provider_accounts by migration 20261122000018. All parent directory reads and provider portal writes now use public.activity_provider_accounts.';
  END IF;
END $$;

-- 2C. Link existing bookings in `public.activity_bookings` to consolidated provider rows
UPDATE public.activity_bookings b
SET
  provider_account_id = p.id,
  provider_key = p.provider_key
FROM public.activity_provider_accounts p
WHERE b.provider_account_id IS NULL
  AND (
    b.provider_key = p.provider_key
    OR b.activity_id = p.id::text
    OR (p.migrated_activity_id IS NOT NULL AND b.activity_id = p.migrated_activity_id::text)
  );

-- ============================================================================
-- 3. KEEP STRICT DENY-ALL RLS ON `public.activity_provider_accounts`
--    (Credentials & session hashes can NEVER be read directly by anon/authenticated)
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

-- ============================================================================
-- 4. HELPER: ATOMIC SEAT RECALCULATION ON `public.activity_provider_accounts`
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
  v_acct public.activity_provider_accounts%ROWTYPE;
  v_total_booked integer := 0;
  v_total_capacity integer := 0;
  v_updated_slots jsonb := '[]'::jsonb;
  v_slot jsonb;
  v_slot_id text;
  v_slot_cap integer;
  v_slot_booked integer;
BEGIN
  SELECT * INTO v_acct
  FROM public.activity_provider_accounts
  WHERE id::text = p_activity_id
     OR (p_provider_key IS NOT NULL AND provider_key = p_provider_key)
     OR (migrated_activity_id IS NOT NULL AND migrated_activity_id::text = p_activity_id)
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RETURN;
  END IF;

  IF jsonb_typeof(v_acct.available_slots) = 'array'
     AND jsonb_array_length(v_acct.available_slots) > 0 THEN
    FOR v_slot IN SELECT * FROM jsonb_array_elements(v_acct.available_slots)
    LOOP
      v_slot_id := COALESCE(v_slot->>'id', '');
      v_slot_cap := GREATEST(1, COALESCE((v_slot->>'seatCapacity')::integer, v_acct.total_seats, 12));

      SELECT COALESCE(SUM(b.seats_booked), 0)::integer INTO v_slot_booked
      FROM public.activity_bookings b
      WHERE (
          b.provider_account_id = v_acct.id
          OR b.provider_key = v_acct.provider_key
          OR b.activity_id = v_acct.id::text
          OR (v_acct.migrated_activity_id IS NOT NULL AND b.activity_id = v_acct.migrated_activity_id::text)
        )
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
    v_total_capacity := GREATEST(1, COALESCE(v_acct.total_seats, 12));
    SELECT COALESCE(SUM(b.seats_booked), 0)::integer INTO v_total_booked
    FROM public.activity_bookings b
    WHERE (
        b.provider_account_id = v_acct.id
        OR b.provider_key = v_acct.provider_key
        OR b.activity_id = v_acct.id::text
        OR (v_acct.migrated_activity_id IS NOT NULL AND b.activity_id = v_acct.migrated_activity_id::text)
      )
      AND b.status = 'Confirmed';
    v_updated_slots := COALESCE(v_acct.available_slots, '[]'::jsonb);
  END IF;

  UPDATE public.activity_provider_accounts
  SET
    available_slots = v_updated_slots,
    seats_booked = v_total_booked,
    remaining_seats = GREATEST(0, v_total_capacity - v_total_booked),
    updated_at = now()
  WHERE id = v_acct.id;
END;
$$;

-- Backfill seats_booked and remaining_seats across all consolidated rows
DO $$
DECLARE
  v_row RECORD;
BEGIN
  FOR v_row IN SELECT id::text AS aid, provider_key FROM public.activity_provider_accounts
  LOOP
    PERFORM public.sync_activity_seat_counts(v_row.aid, v_row.provider_key);
  END LOOP;
END $$;

-- ============================================================================
-- 5. SAFE PUBLIC READ RPCs (PARENT DIRECTORY & SINGLE PROVIDER LISTING)
--    Explicitly excludes encrypted_password, session_token_hash,
--    session_expires_at, and private owner email.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fetch_public_activity_providers()
RETURNS TABLE (
  id uuid,
  provider_key text,
  section text,
  category text,
  category_name text,
  thumbnail_file text,
  image_status text,
  provider_name text,
  offering_title text,
  specialities text,
  area text,
  pincode text,
  pincode_source text,
  city text,
  address text,
  phone text,
  phone_alt text,
  website text,
  instagram text,
  age_min integer,
  age_max integer,
  price_min_inr integer,
  price_max_inr integer,
  price_unit text,
  price_note text,
  schedule text,
  source_name text,
  source_url text,
  verification_status text,
  total_seats integer,
  seats_booked integer,
  remaining_seats integer,
  available_slots jsonb,
  booking_enabled boolean,
  trial_available boolean,
  delivery_format text,
  is_active boolean,
  account_claimed boolean,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT
    p.id,
    p.provider_key,
    p.section,
    p.category,
    p.category_name,
    p.thumbnail_file,
    p.image_status,
    p.business_name AS provider_name,
    p.offering_title,
    p.specialities,
    COALESCE(p.area, '') AS area,
    COALESCE(p.pincode, '') AS pincode,
    p.pincode_source,
    COALESCE(p.city, 'Mumbai') AS city,
    p.address,
    p.phone,
    p.phone_alt,
    p.website,
    p.instagram,
    p.age_min,
    p.age_max,
    p.price_min_inr,
    p.price_max_inr,
    p.price_unit,
    p.price_note,
    p.schedule,
    p.source_name,
    p.source_url,
    p.verification_status,
    p.total_seats,
    p.seats_booked,
    p.remaining_seats,
    p.available_slots,
    p.booking_enabled,
    p.trial_available,
    p.delivery_format,
    p.is_active,
    p.account_claimed,
    p.created_at,
    p.updated_at
  FROM public.activity_provider_accounts p
  WHERE p.is_active = true
  ORDER BY p.section ASC, p.category ASC, p.business_name ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.fetch_public_activity_provider_by_key(
  p_provider_key text
)
RETURNS TABLE (
  id uuid,
  provider_key text,
  section text,
  category text,
  category_name text,
  thumbnail_file text,
  image_status text,
  provider_name text,
  offering_title text,
  specialities text,
  area text,
  pincode text,
  pincode_source text,
  city text,
  address text,
  phone text,
  phone_alt text,
  website text,
  instagram text,
  age_min integer,
  age_max integer,
  price_min_inr integer,
  price_max_inr integer,
  price_unit text,
  price_note text,
  schedule text,
  source_name text,
  source_url text,
  verification_status text,
  total_seats integer,
  seats_booked integer,
  remaining_seats integer,
  available_slots jsonb,
  booking_enabled boolean,
  trial_available boolean,
  delivery_format text,
  is_active boolean,
  account_claimed boolean,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_clean_key text := trim(coalesce(p_provider_key, ''));
BEGIN
  IF v_clean_key = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.provider_key,
    p.section,
    p.category,
    p.category_name,
    p.thumbnail_file,
    p.image_status,
    p.business_name AS provider_name,
    p.offering_title,
    p.specialities,
    COALESCE(p.area, '') AS area,
    COALESCE(p.pincode, '') AS pincode,
    p.pincode_source,
    COALESCE(p.city, 'Mumbai') AS city,
    p.address,
    p.phone,
    p.phone_alt,
    p.website,
    p.instagram,
    p.age_min,
    p.age_max,
    p.price_min_inr,
    p.price_max_inr,
    p.price_unit,
    p.price_note,
    p.schedule,
    p.source_name,
    p.source_url,
    p.verification_status,
    p.total_seats,
    p.seats_booked,
    p.remaining_seats,
    p.available_slots,
    p.booking_enabled,
    p.trial_available,
    p.delivery_format,
    p.is_active,
    p.account_claimed,
    p.created_at,
    p.updated_at
  FROM public.activity_provider_accounts p
  WHERE p.provider_key = v_clean_key
  LIMIT 1;
END;
$$;

-- ============================================================================
-- 6. RPC: REGISTER NEW ACTIVITY PROVIDER ACCOUNT (SINGLE TABLE WRITE)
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
    WHERE a.email IS NOT NULL AND lower(a.email) = v_clean_email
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
    account_claimed,
    session_token_hash,
    session_expires_at,
    profile_completed,
    section,
    category,
    category_name,
    thumbnail_file,
    image_status,
    offering_title,
    specialities,
    area,
    pincode,
    pincode_source,
    city,
    state,
    age_min,
    age_max,
    price_min_inr,
    price_max_inr,
    price_unit,
    schedule,
    source_name,
    verification_status,
    total_seats,
    seats_booked,
    remaining_seats,
    available_slots,
    booking_enabled,
    trial_available,
    delivery_format,
    is_active
  )
  VALUES (
    v_provider_key,
    v_clean_owner,
    v_clean_biz,
    v_clean_email,
    NULLIF(trim(coalesce(p_phone, '')), ''),
    v_clean_pass,
    true,
    true,
    v_token_hash,
    now() + interval '7 days',
    false,
    'Class',
    'art-drawing',
    'Art & Drawing',
    'category-thumbnails/art-drawing.png',
    'provider_portal',
    'Creative Kids Studio Batch',
    'hands-on learning; small group batches',
    'Andheri West',
    '400053',
    'provider_portal',
    'Mumbai',
    'Maharashtra',
    5,
    14,
    2500,
    3500,
    'per_month',
    'Sat, Sun · 10:00 AM – 11:30 AM',
    'GharShala Activity Provider Portal',
    'provider_registered',
    12,
    0,
    12,
    jsonb_build_array(
      jsonb_build_object(
        'id', v_provider_key || '-slot-1',
        'label', 'Sat, Sun · 10:00 AM – 11:30 AM',
        'days', 'Sat, Sun',
        'timeRange', '10:00 AM – 11:30 AM',
        'seatCapacity', 12,
        'seatsBooked', 0,
        'remainingSeats', 12
      )
    ),
    true,
    true,
    'In-Person Studio',
    true
  )
  RETURNING * INTO v_acct;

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
-- 7. RPC: VERIFY EXISTING ACTIVITY PROVIDER LOGIN
--    Explicitly blocks migrated unclaimed rows where email/password are NULL.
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
  IF v_clean_email = '' THEN
    RAISE EXCEPTION 'Please enter your registered email address.';
  END IF;

  SELECT * INTO v_acct
  FROM public.activity_provider_accounts
  WHERE email IS NOT NULL
    AND encrypted_password IS NOT NULL
    AND account_claimed = true
    AND lower(email) = v_clean_email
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
-- 8. RPC: UPDATE ACTIVITY PROVIDER ACCOUNT & PUBLISH LISTING
--    Updates `public.activity_provider_accounts` directly and returns ONLY
--    safe public listing columns (never credential/session columns).
-- ============================================================================
DROP FUNCTION IF EXISTS public.update_activity_provider_account_and_listing(
  text, text, text, text, text, text, text, text, text, text, text, text, text,
  text, text, text, text, text, text, text, integer, integer, integer, integer,
  text, text, text, integer, jsonb, boolean, boolean, text, boolean
);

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
RETURNS TABLE (
  id uuid,
  provider_key text,
  section text,
  category text,
  category_name text,
  thumbnail_file text,
  image_status text,
  provider_name text,
  offering_title text,
  specialities text,
  area text,
  pincode text,
  pincode_source text,
  city text,
  address text,
  phone text,
  phone_alt text,
  website text,
  instagram text,
  age_min integer,
  age_max integer,
  price_min_inr integer,
  price_max_inr integer,
  price_unit text,
  price_note text,
  schedule text,
  source_name text,
  source_url text,
  verification_status text,
  total_seats integer,
  seats_booked integer,
  remaining_seats integer,
  available_slots jsonb,
  booking_enabled boolean,
  trial_available boolean,
  delivery_format text,
  is_active boolean,
  account_claimed boolean,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_token_hash text;
  v_acct public.activity_provider_accounts%ROWTYPE;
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
    AND account_claimed = true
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
    section = p_section,
    category = COALESCE(NULLIF(trim(p_category), ''), 'art-drawing'),
    category_name = COALESCE(NULLIF(trim(p_category_name), ''), 'Art & Drawing'),
    thumbnail_file = v_thumb,
    image_status = 'provider_portal',
    offering_title = trim(coalesce(p_offering_title, '')),
    specialities = trim(coalesce(p_specialities, '')),
    address_line1 = NULLIF(left(trim(coalesce(p_address_line1, '')), 200), ''),
    address_line2 = NULLIF(left(trim(coalesce(p_address_line2, '')), 200), ''),
    landmark = NULLIF(left(trim(coalesce(p_landmark, '')), 160), ''),
    area = COALESCE(NULLIF(left(trim(coalesce(p_area, '')), 120), ''), 'Mumbai'),
    pincode = COALESCE(NULLIF(regexp_replace(coalesce(p_pincode, ''), '[^0-9]', '', 'g'), ''), '400053'),
    pincode_source = 'provider_portal',
    city = COALESCE(NULLIF(left(trim(coalesce(p_city, '')), 100), ''), 'Mumbai'),
    state = COALESCE(NULLIF(left(trim(coalesce(p_state, '')), 100), ''), 'Maharashtra'),
    address = NULLIF(trim(coalesce(p_full_address, '')), ''),
    phone = NULLIF(trim(coalesce(p_phone, '')), ''),
    phone_alt = NULLIF(trim(coalesce(p_phone_alt, '')), ''),
    website = NULLIF(trim(coalesce(p_website, '')), ''),
    instagram = NULLIF(trim(coalesce(p_instagram, '')), ''),
    age_min = p_age_min,
    age_max = p_age_max,
    price_min_inr = p_price_min_inr,
    price_max_inr = p_price_max_inr,
    price_unit = COALESCE(NULLIF(trim(p_price_unit), ''), 'per_month'),
    price_note = NULLIF(trim(coalesce(p_price_note, '')), ''),
    schedule = NULLIF(trim(coalesce(p_schedule, '')), ''),
    source_name = COALESCE(NULLIF(source_name, ''), 'GharShala Activity Provider Portal'),
    verification_status = 'provider_verified',
    total_seats = GREATEST(1, LEAST(200, COALESCE(p_total_seats, 12))),
    available_slots = COALESCE(p_available_slots, '[]'::jsonb),
    booking_enabled = COALESCE(p_booking_enabled, true),
    trial_available = COALESCE(p_trial_available, true),
    delivery_format = CASE
      WHEN p_delivery_format IN ('In-Person Studio', 'Outdoor Ground', 'Online', 'Hybrid')
      THEN p_delivery_format
      ELSE 'In-Person Studio'
    END,
    is_active = COALESCE(p_is_active, true),
    profile_completed = true,
    updated_at = now()
  WHERE id = v_acct.id;

  -- Recalculate confirmed seat counts against the updated slot capacities
  PERFORM public.sync_activity_seat_counts(v_acct.id::text, v_acct.provider_key);

  RETURN QUERY
  SELECT
    p.id,
    p.provider_key,
    p.section,
    p.category,
    p.category_name,
    p.thumbnail_file,
    p.image_status,
    p.business_name AS provider_name,
    p.offering_title,
    p.specialities,
    COALESCE(p.area, '') AS area,
    COALESCE(p.pincode, '') AS pincode,
    p.pincode_source,
    COALESCE(p.city, 'Mumbai') AS city,
    p.address,
    p.phone,
    p.phone_alt,
    p.website,
    p.instagram,
    p.age_min,
    p.age_max,
    p.price_min_inr,
    p.price_max_inr,
    p.price_unit,
    p.price_note,
    p.schedule,
    p.source_name,
    p.source_url,
    p.verification_status,
    p.total_seats,
    p.seats_booked,
    p.remaining_seats,
    p.available_slots,
    p.booking_enabled,
    p.trial_available,
    p.delivery_format,
    p.is_active,
    p.account_claimed,
    p.created_at,
    p.updated_at
  FROM public.activity_provider_accounts p
  WHERE p.id = v_acct.id;
END;
$$;

-- ============================================================================
-- 9. RPC: CREATE ACTIVITY BOOKING WITH ATOMIC SEAT DECREMENT
--    Resolves provider directly from `public.activity_provider_accounts`.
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

  -- Synchronize remaining_seats & per-slot remainingSeats on `public.activity_provider_accounts`
  PERFORM public.sync_activity_seat_counts(COALESCE(v_acct.id::text, p_activity_id), v_resolved_provider_key);

  RETURN v_saved;
END;
$$;

-- ============================================================================
-- 10. RPC: FETCH PROVIDER BOOKINGS (FROM `public.activity_provider_accounts`)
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
    AND account_claimed = true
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
     OR b.activity_id = v_acct.id::text
     OR (v_acct.migrated_activity_id IS NOT NULL AND b.activity_id = v_acct.migrated_activity_id::text)
  ORDER BY b.created_at DESC;
END;
$$;

-- ============================================================================
-- 11. RPC: UPDATE ACTIVITY BOOKING STATUS (OWNERSHIP-VERIFIED + SEAT RE-SYNC)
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
    AND account_claimed = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Provider session expired or invalid.';
  END IF;

  UPDATE public.activity_bookings
  SET status = p_status,
      updated_at = now()
  WHERE booking_key = p_booking_key
    AND (
      provider_key = v_acct.provider_key
      OR provider_account_id = v_acct.id
      OR activity_id = v_acct.id::text
      OR (v_acct.migrated_activity_id IS NOT NULL AND activity_id = v_acct.migrated_activity_id::text)
    )
  RETURNING * INTO v_booking;

  IF v_booking.id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM public.sync_activity_seat_counts(v_acct.id::text, v_acct.provider_key);
  RETURN true;
END;
$$;

-- ============================================================================
-- 11B. RPC: FETCH PROVIDER ADDRESS FOR SESSION (WORKS EVEN WHEN LISTING PAUSED)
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
    AND account_claimed = true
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
-- 12. LEAST-PRIVILEGE GRANTS
-- ============================================================================
REVOKE ALL ON FUNCTION public.sync_activity_seat_counts(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sync_activity_seat_counts(text, text) FROM anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fetch_public_activity_providers()
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.fetch_public_activity_provider_by_key(text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.fetch_activity_provider_address_for_session(text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.register_activity_provider_account(text, text, text, text, text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.verify_activity_provider_login(text, text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.update_activity_provider_account_and_listing(
  text, text, text, text, text, text, text, text, text, text, text, text, text,
  text, text, text, text, text, text, text, integer, integer, integer, integer,
  text, text, text, integer, jsonb, boolean, boolean, text, boolean
) TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_activity_booking_with_seats(
  text, text, text, text, text, text, text, text, text, integer, text, text,
  text, text, text, text, date, integer, text, integer, text, text, integer
) TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.fetch_activity_bookings_for_provider_session(text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.update_activity_booking_status_for_provider_session(text, text, text)
  TO anon, authenticated, service_role;
