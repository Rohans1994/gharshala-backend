-- ============================================================================
-- Migration: 20261121000013_tutor_accounts.sql
-- Purpose:
--   1. Creates `public.tutor_accounts` for separate Tutor Sign-Up & Login
--      (Email + OTP verified on sign-up + Blowfish-encrypted password).
--   2. Links each tutor account 1-to-1 to their public listing in `public.tutors`
--      via `tutor_key` and `tutor_account_id`, so edits made in Tutor Account
--      immediately appear in the Parent Dashboard's Book Tutors directory.
--   3. Indexes `public.tutor_bookings` by `tutor_id` so logged-in tutors can
--      view all student bookings grouped per day, subject, mode, and slot.
--   4. Locks down `public.tutor_accounts` with strict RLS and exposes
--      SECURITY DEFINER RPCs for registration, login, session-verified profile
--      updates, tutor booking reads/updates, and sign-out.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. TUTOR ACCOUNTS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tutor_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tutor_key text UNIQUE NOT NULL,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) > 0),
  email text UNIQUE NOT NULL,
  phone text,
  encrypted_password text NOT NULL,
  email_verified boolean NOT NULL DEFAULT true,
  session_token_hash text,
  session_expires_at timestamptz,
  profile_completed boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tutor_accounts_email_lower
  ON public.tutor_accounts (lower(email));

CREATE INDEX IF NOT EXISTS idx_tutor_accounts_session_hash
  ON public.tutor_accounts (session_token_hash)
  WHERE session_token_hash IS NOT NULL;

-- Automatically encrypt passwords with pgcrypto Blowfish on insert/update
CREATE OR REPLACE FUNCTION public.encrypt_tutor_account_password_trigger()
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

DROP TRIGGER IF EXISTS trg_encrypt_tutor_account_password ON public.tutor_accounts;
CREATE TRIGGER trg_encrypt_tutor_account_password
BEFORE INSERT OR UPDATE OF encrypted_password ON public.tutor_accounts
FOR EACH ROW EXECUTE FUNCTION public.encrypt_tutor_account_password_trigger();

-- Link `public.tutors` to `public.tutor_accounts`
ALTER TABLE public.tutors
  ADD COLUMN IF NOT EXISTS tutor_account_id uuid REFERENCES public.tutor_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tutors_account_id
  ON public.tutors (tutor_account_id)
  WHERE tutor_account_id IS NOT NULL;

-- Index `public.tutor_bookings` by `tutor_id` for fast Tutor Dashboard queries
CREATE INDEX IF NOT EXISTS idx_tutor_bookings_tutor_status
  ON public.tutor_bookings (tutor_id, status, created_at DESC);

-- Strict RLS on `public.tutor_accounts`: no direct client SELECT/INSERT/UPDATE/DELETE
ALTER TABLE public.tutor_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "No direct public access to tutor_accounts" ON public.tutor_accounts;
CREATE POLICY "No direct public access to tutor_accounts"
  ON public.tutor_accounts
  FOR ALL
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 2. RPC: REGISTER NEW TUTOR ACCOUNT (+ INITIAL PUBLIC LISTING)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.register_tutor_account(
  p_full_name text,
  p_email text,
  p_phone text,
  p_raw_password text
)
RETURNS TABLE (
  account_id uuid,
  tutor_key text,
  full_name text,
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
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_existing_id uuid;
  v_new_id uuid := gen_random_uuid();
  v_tutor_key text;
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_token_hash text := encode(digest(v_token, 'sha256'), 'hex');
BEGIN
  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'Please enter your full name.';
  END IF;
  IF v_clean_email = '' OR position('@' in v_clean_email) = 0 THEN
    RAISE EXCEPTION 'Please enter a valid email address.';
  END IF;
  IF char_length(coalesce(p_raw_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password must be at least 6 characters.';
  END IF;

  SELECT ta.id INTO v_existing_id
  FROM public.tutor_accounts ta
  WHERE lower(ta.email) = v_clean_email
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RAISE EXCEPTION 'A tutor account with this email already exists. Please use Tutor Login instead.';
  END IF;

  v_tutor_key := 'tutor-portal-' || substr(replace(v_new_id::text, '-', ''), 1, 12);

  INSERT INTO public.tutor_accounts (
    id,
    tutor_key,
    full_name,
    email,
    phone,
    encrypted_password,
    email_verified,
    session_token_hash,
    session_expires_at,
    profile_completed
  )
  VALUES (
    v_new_id,
    v_tutor_key,
    v_clean_name,
    v_clean_email,
    v_clean_phone,
    crypt(p_raw_password, gen_salt('bf', 10)),
    true,
    v_token_hash,
    now() + interval '7 days',
    false
  );

  -- Create initial linked listing in `public.tutors` (editable immediately in Tutor Account)
  INSERT INTO public.tutors (
    tutor_key,
    tutor_account_id,
    source,
    verified_on_source,
    featured_on_source,
    name,
    headline,
    qualification,
    experience_years,
    levels,
    subjects,
    subject_domains,
    nios_subject_codes,
    languages,
    delivery_mode,
    area,
    pincode,
    city,
    fee_min_inr,
    fee_max_inr,
    fee_unit,
    hourly_fee_online_inr,
    monthly_pack_8_sessions_inr,
    rates,
    bio,
    tma_support,
    timing_buckets,
    available_slots,
    rating,
    completed_sessions_count,
    is_active
  )
  VALUES (
    v_tutor_key,
    v_new_id,
    'GharShala Tutor Portal',
    true,
    false,
    v_clean_name,
    'NIOS Homeschool Tutor',
    'Verified Educator',
    1,
    ARRAY['LEVEL_B', 'LEVEL_C']::text[],
    ARRAY['Mathematics', 'Science']::text[],
    ARRAY['Mathematics', 'Science & EVS']::text[],
    ARRAY['B103', 'C103', 'C105']::text[],
    ARRAY['English', 'Hindi']::text[],
    'Online & Offline',
    'Mumbai',
    '400053',
    'Mumbai',
    2500,
    4000,
    'per_month',
    600,
    2500,
    '[]'::jsonb,
    'New GharShala registered tutor. Complete your Tutor Account details so parents see your exact subjects, rates, location, and slots.',
    true,
    ARRAY['Evening', 'Weekend']::text[],
    '[{"id":"default-slot-1","label":"Mon / Wed · 05:30 – 06:30 PM","bucket":"Evening","days":"Mon, Wed","timeRange":"05:30 – 06:30 PM","supportedModes":["Online","Offline"]}]'::jsonb,
    4.8,
    0,
    true
  )
  ON CONFLICT (tutor_key) DO NOTHING;

  RETURN QUERY
  SELECT
    v_new_id,
    v_tutor_key,
    v_clean_name,
    v_clean_email,
    v_clean_phone,
    false,
    v_token;
END;
$$;

-- ============================================================================
-- 3. RPC: VERIFY EXISTING TUTOR LOGIN (EMAIL + PASSWORD)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.verify_tutor_account_login(
  p_email text,
  p_raw_password text
)
RETURNS TABLE (
  account_id uuid,
  tutor_key text,
  full_name text,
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
  v_acct public.tutor_accounts;
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_token_hash text := encode(digest(v_token, 'sha256'), 'hex');
BEGIN
  SELECT * INTO v_acct
  FROM public.tutor_accounts ta
  WHERE lower(ta.email) = v_clean_email
    AND ta.is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL
     OR v_acct.encrypted_password <> crypt(coalesce(p_raw_password, ''), v_acct.encrypted_password) THEN
    RAISE EXCEPTION 'Invalid email or password. Please check your details or sign up as a new tutor.';
  END IF;

  UPDATE public.tutor_accounts
  SET
    session_token_hash = v_token_hash,
    session_expires_at = now() + interval '7 days',
    updated_at = now()
  WHERE id = v_acct.id;

  RETURN QUERY
  SELECT
    v_acct.id,
    v_acct.tutor_key,
    v_acct.full_name,
    v_acct.email,
    v_acct.phone,
    v_acct.profile_completed,
    v_token;
END;
$$;

-- ============================================================================
-- 4. RPC: UPDATE AUTHENTICATED TUTOR PROFILE & PUBLISH TO `public.tutors`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_tutor_account_and_listing(
  p_session_token text,
  p_full_name text,
  p_phone text,
  p_headline text,
  p_qualification text,
  p_experience_years integer,
  p_levels text[],
  p_subjects text[],
  p_subject_domains text[],
  p_nios_subject_codes text[],
  p_languages text[],
  p_delivery_mode text,
  p_offline_format text,
  p_area text,
  p_pincode text,
  p_city text,
  p_travel_radius_km integer,
  p_fee_unit text,
  p_fee_min_inr integer,
  p_fee_max_inr integer,
  p_hourly_fee_online_inr integer,
  p_hourly_fee_offline_inr integer,
  p_monthly_pack_8_sessions_inr integer,
  p_rates jsonb,
  p_bio text,
  p_tma_support boolean,
  p_timing_buckets text[],
  p_available_slots jsonb,
  p_is_active boolean DEFAULT true
)
RETURNS public.tutors
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text := encode(digest(coalesce(p_session_token, ''), 'sha256'), 'hex');
  v_acct public.tutor_accounts;
  v_saved public.tutors;
  v_mode text := CASE
    WHEN p_delivery_mode IN ('Online', 'Offline', 'Online & Offline') THEN p_delivery_mode
    ELSE 'Online & Offline'
  END;
  v_unit text := CASE
    WHEN p_fee_unit IN ('per_month', 'per_hour') THEN p_fee_unit
    ELSE 'per_month'
  END;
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

  UPDATE public.tutor_accounts
  SET
    full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
    phone = nullif(trim(coalesce(p_phone, '')), ''),
    profile_completed = true,
    updated_at = now()
  WHERE id = v_acct.id;

  INSERT INTO public.tutors (
    tutor_key,
    tutor_account_id,
    source,
    verified_on_source,
    name,
    headline,
    qualification,
    experience_years,
    levels,
    subjects,
    subject_domains,
    nios_subject_codes,
    languages,
    delivery_mode,
    offline_format,
    area,
    pincode,
    city,
    travel_radius_km,
    fee_min_inr,
    fee_max_inr,
    fee_unit,
    hourly_fee_online_inr,
    hourly_fee_offline_inr,
    monthly_pack_8_sessions_inr,
    rates,
    bio,
    tma_support,
    timing_buckets,
    available_slots,
    is_active,
    updated_at
  )
  VALUES (
    v_acct.tutor_key,
    v_acct.id,
    'GharShala Tutor Portal',
    true,
    coalesce(nullif(trim(p_full_name), ''), v_acct.full_name),
    coalesce(trim(p_headline), ''),
    coalesce(trim(p_qualification), ''),
    greatest(0, coalesce(p_experience_years, 0)),
    coalesce(p_levels, ARRAY['LEVEL_B', 'LEVEL_C']::text[]),
    coalesce(p_subjects, '{}'::text[]),
    coalesce(p_subject_domains, '{}'::text[]),
    coalesce(p_nios_subject_codes, '{}'::text[]),
    coalesce(p_languages, ARRAY['English', 'Hindi']::text[]),
    v_mode,
    nullif(trim(coalesce(p_offline_format, '')), ''),
    coalesce(trim(p_area), 'Mumbai'),
    coalesce(trim(p_pincode), ''),
    coalesce(nullif(trim(p_city), ''), 'Mumbai'),
    p_travel_radius_km,
    p_fee_min_inr,
    p_fee_max_inr,
    v_unit,
    greatest(0, coalesce(p_hourly_fee_online_inr, 0)),
    p_hourly_fee_offline_inr,
    greatest(0, coalesce(p_monthly_pack_8_sessions_inr, 0)),
    coalesce(p_rates, '[]'::jsonb),
    coalesce(trim(p_bio), ''),
    coalesce(p_tma_support, false),
    coalesce(p_timing_buckets, ARRAY['Evening', 'Weekend']::text[]),
    coalesce(p_available_slots, '[]'::jsonb),
    coalesce(p_is_active, true),
    now()
  )
  ON CONFLICT (tutor_key) DO UPDATE SET
    tutor_account_id = v_acct.id,
    name = EXCLUDED.name,
    headline = EXCLUDED.headline,
    qualification = EXCLUDED.qualification,
    experience_years = EXCLUDED.experience_years,
    levels = EXCLUDED.levels,
    subjects = EXCLUDED.subjects,
    subject_domains = EXCLUDED.subject_domains,
    nios_subject_codes = EXCLUDED.nios_subject_codes,
    languages = EXCLUDED.languages,
    delivery_mode = EXCLUDED.delivery_mode,
    offline_format = EXCLUDED.offline_format,
    area = EXCLUDED.area,
    pincode = EXCLUDED.pincode,
    city = EXCLUDED.city,
    travel_radius_km = EXCLUDED.travel_radius_km,
    fee_min_inr = EXCLUDED.fee_min_inr,
    fee_max_inr = EXCLUDED.fee_max_inr,
    fee_unit = EXCLUDED.fee_unit,
    hourly_fee_online_inr = EXCLUDED.hourly_fee_online_inr,
    hourly_fee_offline_inr = EXCLUDED.hourly_fee_offline_inr,
    monthly_pack_8_sessions_inr = EXCLUDED.monthly_pack_8_sessions_inr,
    rates = EXCLUDED.rates,
    bio = EXCLUDED.bio,
    tma_support = EXCLUDED.tma_support,
    timing_buckets = EXCLUDED.timing_buckets,
    available_slots = EXCLUDED.available_slots,
    is_active = EXCLUDED.is_active,
    updated_at = now()
  RETURNING * INTO v_saved;

  RETURN v_saved;
END;
$$;

-- ============================================================================
-- 5. RPC: FETCH BOOKINGS FOR AUTHENTICATED TUTOR (JOINED WITH PARENT CONTACT)
-- ============================================================================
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
    tb.created_at
  FROM public.tutor_bookings tb
  LEFT JOIN public.users u ON u.id = tb.parent_id
  WHERE tb.tutor_id = v_acct.tutor_key
  ORDER BY tb.created_at DESC;
END;
$$;

-- ============================================================================
-- 6. RPC: UPDATE BOOKING STATUS BY AUTHENTICATED TUTOR (OWNERSHIP ENFORCED)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_tutor_booking_status_for_session(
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
  v_token_hash text := encode(digest(coalesce(p_session_token, ''), 'sha256'), 'hex');
  v_acct public.tutor_accounts;
  v_updated integer;
BEGIN
  IF p_status NOT IN ('Confirmed', 'Cancelled') THEN
    RAISE EXCEPTION 'Invalid booking status.';
  END IF;

  SELECT * INTO v_acct
  FROM public.tutor_accounts ta
  WHERE ta.session_token_hash = v_token_hash
    AND ta.session_expires_at > now()
    AND ta.is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Your tutor session has expired. Please sign in again.';
  END IF;

  UPDATE public.tutor_bookings
  SET status = p_status, updated_at = now()
  WHERE booking_key = p_booking_key
    AND tutor_id = v_acct.tutor_key;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- ============================================================================
-- 7. RPC: SIGN OUT TUTOR SESSION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sign_out_tutor_session(
  p_session_token text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text := encode(digest(coalesce(p_session_token, ''), 'sha256'), 'hex');
BEGIN
  UPDATE public.tutor_accounts
  SET session_token_hash = NULL, session_expires_at = NULL, updated_at = now()
  WHERE session_token_hash = v_token_hash;
END;
$$;
