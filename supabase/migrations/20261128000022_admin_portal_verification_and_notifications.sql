-- ============================================================================
-- Migration 22: GharShala Admin Portal, Certification Verification,
--               Block / Soft-Delete Controls & Broadcast/Targeted Notifications
-- ============================================================================
-- Safe to run multiple times (fully idempotent).
-- Run this script in Supabase SQL Editor.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. ADMIN ACCOUNTS TABLE (`public.admin_accounts`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (char_length(trim(full_name)) > 0),
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin')),
  encrypted_password text NOT NULL,
  session_token_hash text,
  session_expires_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_accounts_email_lower
  ON public.admin_accounts (lower(email));
CREATE INDEX IF NOT EXISTS idx_admin_accounts_session_hash
  ON public.admin_accounts (session_token_hash)
  WHERE session_token_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.encrypt_admin_account_password()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NEW.email IS NOT NULL THEN
    NEW.email := lower(trim(NEW.email));
  END IF;

  IF NEW.encrypted_password IS NOT NULL
     AND NEW.encrypted_password NOT LIKE '$2a$%'
     AND NEW.encrypted_password NOT LIKE '$2b$%'
     AND NEW.encrypted_password NOT LIKE '$2y$%' THEN
    NEW.encrypted_password := crypt(NEW.encrypted_password, gen_salt('bf', 10));
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_encrypt_admin_account_password ON public.admin_accounts;
CREATE TRIGGER trg_encrypt_admin_account_password
  BEFORE INSERT OR UPDATE OF encrypted_password, email ON public.admin_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.encrypt_admin_account_password();

ALTER TABLE public.admin_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny direct access to admin_accounts" ON public.admin_accounts;
CREATE POLICY "Deny direct access to admin_accounts"
  ON public.admin_accounts
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 2. BLOCK & SOFT-DELETE + VERIFICATION COLUMNS ON ALL ENTITY TABLES
-- ============================================================================
-- 2A. Parents (`public.users`)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_users_moderation_status
  ON public.users (is_blocked, deleted_at);

-- 2B. Tutors (`public.tutor_accounts` & `public.tutors`)
ALTER TABLE public.tutor_accounts
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE public.tutors
  ADD COLUMN IF NOT EXISTS admin_verified_credentials boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_tutor_accounts_moderation_status
  ON public.tutor_accounts (is_blocked, deleted_at);
CREATE INDEX IF NOT EXISTS idx_tutors_moderation_status
  ON public.tutors (is_active, is_blocked, deleted_at);

-- 2C. Activity Providers (`public.activity_provider_accounts`)
ALTER TABLE public.activity_provider_accounts
  ADD COLUMN IF NOT EXISTS is_blocked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS blocked_reason text,
  ADD COLUMN IF NOT EXISTS blocked_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS admin_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS certification_notes text;

CREATE INDEX IF NOT EXISTS idx_activity_providers_moderation_status
  ON public.activity_provider_accounts (is_active, is_blocked, deleted_at);

-- ============================================================================
-- 3. ENFORCE BLOCK & SOFT-DELETE ON PUBLIC LISTINGS AND PORTAL LOGINS
-- ============================================================================
-- 3A. Public Tutor Directory RLS: hide blocked or soft-deleted tutors
DROP POLICY IF EXISTS "Allow public read of tutors" ON public.tutors;
CREATE POLICY "Allow public read of tutors"
  ON public.tutors
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true AND is_blocked = false AND deleted_at IS NULL);

-- 3B. Parent Login RPC: reject blocked or soft-deleted parents
CREATE OR REPLACE FUNCTION public.verify_parent_user_login(
  p_email text,
  p_raw_or_cipher_password text
)
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user public.users;
BEGIN
  SELECT *
  INTO v_user
  FROM public.users u
  WHERE lower(u.email) = lower(trim(coalesce(p_email, '')))
    AND u.encrypted_password = crypt(coalesce(p_raw_or_cipher_password, ''), u.encrypted_password)
  LIMIT 1;

  IF v_user.id IS NULL THEN
    RETURN v_user;
  END IF;

  IF v_user.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This parent account has been deactivated by GharShala Admin.';
  END IF;

  IF COALESCE(v_user.is_blocked, false) = true THEN
    RAISE EXCEPTION 'This parent account has been temporarily blocked by GharShala Admin.%',
      CASE WHEN NULLIF(trim(coalesce(v_user.blocked_reason, '')), '') IS NOT NULL
        THEN ' Reason: ' || trim(v_user.blocked_reason)
        ELSE ''
      END;
  END IF;

  RETURN v_user;
END;
$$;

-- 3C. Tutor Login RPC: reject blocked or soft-deleted tutors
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
  LIMIT 1;

  IF v_acct.id IS NULL
     OR v_acct.encrypted_password <> crypt(coalesce(p_raw_password, ''), v_acct.encrypted_password) THEN
    RAISE EXCEPTION 'Invalid email or password. Please check your details or sign up as a new tutor.';
  END IF;

  IF v_acct.deleted_at IS NOT NULL OR v_acct.is_active = false THEN
    RAISE EXCEPTION 'This tutor account has been deactivated by GharShala Admin.';
  END IF;

  IF COALESCE(v_acct.is_blocked, false) = true THEN
    RAISE EXCEPTION 'This tutor account has been temporarily blocked by GharShala Admin.%',
      CASE WHEN NULLIF(trim(coalesce(v_acct.blocked_reason, '')), '') IS NOT NULL
        THEN ' Reason: ' || trim(v_acct.blocked_reason)
        ELSE ''
      END;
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

-- 3D. Activity Provider Login RPC: reject blocked or soft-deleted providers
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

  IF v_acct.deleted_at IS NOT NULL OR v_acct.is_active = false THEN
    RAISE EXCEPTION 'This activity provider account has been deactivated by GharShala Admin.';
  END IF;

  IF COALESCE(v_acct.is_blocked, false) = true THEN
    RAISE EXCEPTION 'This activity provider account has been temporarily blocked by GharShala Admin.%',
      CASE WHEN NULLIF(trim(coalesce(v_acct.blocked_reason, '')), '') IS NOT NULL
        THEN ' Reason: ' || trim(v_acct.blocked_reason)
        ELSE ''
      END;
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

-- 3E. Public Activity Providers RPC: exclude blocked & soft-deleted providers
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
    AND COALESCE(p.is_blocked, false) = false
    AND p.deleted_at IS NULL
  ORDER BY p.section ASC, p.category ASC, p.business_name ASC;
END;
$$;

-- ============================================================================
-- 4. ADMIN NOTIFICATIONS & READ RECEIPTS TABLES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_role text NOT NULL CHECK (recipient_role IN ('parent', 'tutor', 'activity_provider', 'all')),
  target_scope text NOT NULL CHECK (target_scope IN ('specific', 'all')),
  target_entity_id text,
  target_entity_label text,
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  message text NOT NULL CHECK (char_length(trim(message)) > 0),
  priority text NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'important', 'urgent')),
  created_by_admin_id uuid REFERENCES public.admin_accounts(id) ON DELETE SET NULL,
  created_by_name text NOT NULL DEFAULT 'GharShala Admin',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_role_scope
  ON public.admin_notifications (recipient_role, target_scope, is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_target_entity
  ON public.admin_notifications (target_entity_id)
  WHERE target_entity_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.admin_notification_reads (
  notification_id uuid NOT NULL REFERENCES public.admin_notifications(id) ON DELETE CASCADE,
  reader_role text NOT NULL CHECK (reader_role IN ('parent', 'tutor', 'activity_provider')),
  reader_entity_id text NOT NULL,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, reader_role, reader_entity_id)
);

ALTER TABLE public.admin_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notification_reads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny direct access to admin_notifications" ON public.admin_notifications;
CREATE POLICY "Deny direct access to admin_notifications"
  ON public.admin_notifications FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Deny direct access to admin_notification_reads" ON public.admin_notification_reads;
CREATE POLICY "Deny direct access to admin_notification_reads"
  ON public.admin_notification_reads FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

-- ============================================================================
-- 5. INTERNAL HELPER: VALIDATE ADMIN SESSION TOKEN
-- ============================================================================
CREATE OR REPLACE FUNCTION public.require_valid_admin_session(p_session_token text)
RETURNS public.admin_accounts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_token text := trim(coalesce(p_session_token, ''));
  v_hash text;
  v_admin public.admin_accounts%ROWTYPE;
BEGIN
  IF v_clean_token = '' THEN
    RAISE EXCEPTION 'Admin session required. Please sign in to GharShala Admin.';
  END IF;

  v_hash := encode(digest(v_clean_token, 'sha256'), 'hex');

  SELECT * INTO v_admin
  FROM public.admin_accounts
  WHERE session_token_hash = v_hash
    AND is_active = true
    AND session_expires_at > now()
  LIMIT 1;

  IF v_admin.id IS NULL THEN
    RAISE EXCEPTION 'Your admin session has expired or is invalid. Please sign in again.';
  END IF;

  RETURN v_admin;
END;
$$;

-- ============================================================================
-- 6. ADMIN AUTHENTICATION & FIRST-RUN BOOTSTRAP RPCs
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_has_any_account()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.admin_accounts WHERE is_active = true);
$$;

CREATE OR REPLACE FUNCTION public.bootstrap_first_admin_account(
  p_full_name text,
  p_email text,
  p_raw_password text
)
RETURNS TABLE (
  admin_id uuid,
  full_name text,
  email text,
  role text,
  session_token text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_pass text := trim(coalesce(p_raw_password, ''));
  v_token text;
  v_hash text;
  v_admin public.admin_accounts%ROWTYPE;
BEGIN
  -- Serialize first-run setup to prevent duplicate race-condition claims
  LOCK TABLE public.admin_accounts IN EXCLUSIVE MODE;

  IF EXISTS (SELECT 1 FROM public.admin_accounts) THEN
    RAISE EXCEPTION 'An admin account has already been configured. Please sign in with your admin credentials.';
  END IF;

  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'Admin full name is required.';
  END IF;
  IF v_clean_email = '' OR position('@' IN v_clean_email) = 0 THEN
    RAISE EXCEPTION 'A valid admin email address is required.';
  END IF;
  IF char_length(v_clean_pass) < 8 THEN
    RAISE EXCEPTION 'Admin password must be at least 8 characters.';
  END IF;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_hash := encode(digest(v_token, 'sha256'), 'hex');

  INSERT INTO public.admin_accounts (
    full_name,
    email,
    role,
    encrypted_password,
    session_token_hash,
    session_expires_at,
    is_active,
    last_login_at
  )
  VALUES (
    v_clean_name,
    v_clean_email,
    'super_admin',
    v_clean_pass,
    v_hash,
    now() + interval '24 hours',
    true,
    now()
  )
  RETURNING * INTO v_admin;

  RETURN QUERY
  SELECT
    v_admin.id,
    v_admin.full_name,
    v_admin.email,
    v_admin.role,
    v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_admin_login(
  p_email text,
  p_raw_password text
)
RETURNS TABLE (
  admin_id uuid,
  full_name text,
  email text,
  role text,
  session_token text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_admin public.admin_accounts%ROWTYPE;
  v_token text;
  v_hash text;
BEGIN
  SELECT * INTO v_admin
  FROM public.admin_accounts a
  WHERE lower(a.email) = v_clean_email
    AND a.is_active = true
  LIMIT 1;

  IF v_admin.id IS NULL
     OR v_admin.encrypted_password <> crypt(coalesce(p_raw_password, ''), v_admin.encrypted_password) THEN
    RAISE EXCEPTION 'Invalid admin email or password.';
  END IF;

  v_token := encode(gen_random_bytes(32), 'hex');
  v_hash := encode(digest(v_token, 'sha256'), 'hex');

  UPDATE public.admin_accounts
  SET
    session_token_hash = v_hash,
    session_expires_at = now() + interval '24 hours',
    last_login_at = now(),
    updated_at = now()
  WHERE id = v_admin.id;

  RETURN QUERY
  SELECT
    v_admin.id,
    v_admin.full_name,
    v_admin.email,
    v_admin.role,
    v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.sign_out_admin_session(p_session_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_token text := trim(coalesce(p_session_token, ''));
  v_hash text;
BEGIN
  IF v_clean_token = '' THEN
    RETURN;
  END IF;
  v_hash := encode(digest(v_clean_token, 'sha256'), 'hex');

  UPDATE public.admin_accounts
  SET
    session_token_hash = NULL,
    session_expires_at = NULL,
    updated_at = now()
  WHERE session_token_hash = v_hash;
END;
$$;

-- ============================================================================
-- 7. ADMIN SNAPSHOT RPC: FULL DETAIL VIEW OF PARENTS, TUTORS, PROVIDERS, NOTIFS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_fetch_dashboard_snapshot(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin public.admin_accounts%ROWTYPE;
  v_parents jsonb := '[]'::jsonb;
  v_tutors jsonb := '[]'::jsonb;
  v_providers jsonb := '[]'::jsonb;
  v_notifications jsonb := '[]'::jsonb;
BEGIN
  v_admin := public.require_valid_admin_session(p_session_token);

  -- 7A. Parents with nested Kids, Guardians, Timetables & Booking counts
  SELECT COALESCE(jsonb_agg(parent_obj ORDER BY created_at DESC), '[]'::jsonb)
  INTO v_parents
  FROM (
    SELECT
      u.created_at,
      jsonb_build_object(
        'id', u.id,
        'fullName', u.full_name,
        'email', u.email,
        'phone', u.phone,
        'addressLine', u.address_line,
        'pincode', u.pincode,
        'neighbourhood', u.neighbourhood,
        'city', u.city,
        'state', u.state,
        'preferredLanguage', u.preferred_language,
        'isBlocked', COALESCE(u.is_blocked, false),
        'blockedReason', u.blocked_reason,
        'blockedAt', u.blocked_at,
        'deletedAt', u.deleted_at,
        'createdAt', u.created_at,
        'kids', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', k.id,
            'name', k.name,
            'ageYears', k.age_years,
            'dateOfBirth', k.date_of_birth,
            'currentClassLevel', k.current_class_level,
            'startingPathway', k.starting_pathway,
            'targetNiosYear', k.target_nios_year,
            'desiredActivities', COALESCE(k.desired_activities, '[]'::jsonb),
            'pincode', k.pincode,
            'neighbourhood', k.neighbourhood,
            'city', k.city,
            'state', k.state
          ) ORDER BY k.created_at ASC)
          FROM public.kids k
          WHERE k.parent_id = u.id
        ), '[]'::jsonb),
        'guardians', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', g.id,
            'kidId', g.kid_id,
            'memberSlot', g.member_slot,
            'name', g.name,
            'roleType', g.role_type,
            'isParent', g.is_parent,
            'isRelative', g.is_relative,
            'isGuardian', g.is_guardian,
            'enabled', g.enabled,
            'jobType', g.job_type,
            'days', array_to_string(COALESCE(g.days, ARRAY[]::text[]), ', '),
            'startTime', g.start_time,
            'endTime', g.end_time,
            'commuteMinutes', g.commute_minutes,
            'subjectsSupported', COALESCE(to_jsonb(g.subjects_supported), '[]'::jsonb)
          ) ORDER BY g.created_at ASC)
          FROM public.guardian g
          WHERE g.parent_id = u.id
        ), '[]'::jsonb),
        'timetables', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', tt.id,
            'kidId', tt.kid_id,
            'obeStageCode', tt.obe_stage_code,
            'ageBand', tt.age_band,
            'readinessScore', tt.readiness_score,
            'deliveryModel', tt.delivery_model,
            'oneLineSummary', tt.one_line_summary,
            'updatedAt', tt.updated_at
          ) ORDER BY tt.updated_at DESC)
          FROM public.timetable tt
          WHERE tt.parent_id = u.id
        ), '[]'::jsonb),
        'tutorBookingsCount', (
          SELECT count(*)::integer FROM public.tutor_bookings tb
          WHERE tb.parent_id = u.id
        ),
        'activityBookingsCount', (
          SELECT count(*)::integer FROM public.activity_bookings ab
          WHERE ab.parent_id = u.id::text OR lower(coalesce(ab.parent_email, '')) = lower(u.email)
        )
      ) AS parent_obj
    FROM public.users u
  ) p_rows;

  -- 7B. Tutors (registered tutor_accounts joined with public.tutors + directory-only tutors)
  SELECT COALESCE(jsonb_agg(tutor_obj ORDER BY sort_ts DESC), '[]'::jsonb)
  INTO v_tutors
  FROM (
    SELECT
      COALESCE(ta.created_at, t.created_at, now()) AS sort_ts,
      jsonb_build_object(
        'id', COALESCE(ta.id::text, t.id::text),
        'accountId', ta.id,
        'tutorRowId', t.id,
        'tutorKey', COALESCE(ta.tutor_key, t.tutor_key),
        'hasPortalAccount', (ta.id IS NOT NULL),
        'fullName', COALESCE(ta.full_name, t.name),
        'email', ta.email,
        'phone', ta.phone,
        'headline', t.headline,
        'qualification', t.qualification,
        'experienceYears', COALESCE(t.experience_years, 0),
        'levels', COALESCE(t.levels, ARRAY[]::text[]),
        'subjects', COALESCE(t.subjects, ARRAY[]::text[]),
        'deliveryMode', COALESCE(t.delivery_mode, 'Online & Offline'),
        'area', COALESCE(t.area, ''),
        'pincode', COALESCE(t.pincode, ''),
        'city', COALESCE(t.city, 'Mumbai'),
        'monthlyFeeOnlineInr', (to_jsonb(t)->>'monthly_fee_online_inr')::integer,
        'monthlyFeeOfflineInr', (to_jsonb(t)->>'monthly_fee_offline_inr')::integer,
        'trialSessionFeeInr', (to_jsonb(t)->>'trial_session_fee_inr')::integer,
        'weeklyRecurringFeeInr', (to_jsonb(t)->>'weekly_recurring_fee_inr')::integer,
        'monthlyPack8SessionsInr', t.monthly_pack_8_sessions_inr,
        'hourlyFeeOnlineInr', t.hourly_fee_online_inr,
        'profileCompleted', COALESCE(ta.profile_completed, true),
        'kycVerificationStatus', COALESCE(ta.kyc_verification_status, CASE WHEN COALESCE(t.admin_verified_credentials, false) THEN 'verified' ELSE 'unsubmitted' END),
        'adminVerifiedCredentials', COALESCE(t.admin_verified_credentials, false),
        'isActive', COALESCE(ta.is_active, t.is_active, true),
        'isBlocked', COALESCE(ta.is_blocked, t.is_blocked, false),
        'blockedReason', COALESCE(ta.blocked_reason, t.blocked_reason),
        'blockedAt', COALESCE(ta.blocked_at, t.blocked_at),
        'deletedAt', COALESCE(ta.deleted_at, t.deleted_at),
        'createdAt', COALESCE(ta.created_at, t.created_at),
        'bookingsCount', (
          SELECT count(*)::integer FROM public.tutor_bookings tb
          WHERE tb.tutor_id = COALESCE(ta.tutor_key, t.tutor_key)
        ),
        'verificationDocuments', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', d.id,
            'documentKind', d.document_category,
            'documentSubtype', d.document_type,
            'storageBucket', d.bucket_id,
            'storagePath', d.storage_path,
            'fileName', d.original_file_name,
            'mimeType', d.mime_type,
            'fileSizeBytes', d.file_size_bytes,
            'verificationStatus', d.verification_status,
            'reviewerNotes', d.admin_notes,
            'reviewedAt', d.verified_at,
            'uploadedAt', d.uploaded_at
          ) ORDER BY d.uploaded_at DESC)
          FROM public.tutor_verification_documents d
          WHERE (ta.id IS NOT NULL AND d.tutor_account_id = ta.id)
             OR d.tutor_key = COALESCE(ta.tutor_key, t.tutor_key)
        ), '[]'::jsonb)
      ) AS tutor_obj
    FROM public.tutors t
    FULL OUTER JOIN public.tutor_accounts ta ON ta.tutor_key = t.tutor_key
  ) t_rows;

  -- 7C. Activity Providers (`public.activity_provider_accounts`)
  SELECT COALESCE(jsonb_agg(provider_obj ORDER BY sort_ts DESC), '[]'::jsonb)
  INTO v_providers
  FROM (
    SELECT
      p.created_at AS sort_ts,
      jsonb_build_object(
        'id', p.id,
        'providerKey', p.provider_key,
        'ownerName', p.owner_name,
        'businessName', p.business_name,
        'email', p.email,
        'phone', p.phone,
        'accountClaimed', COALESCE(p.account_claimed, false),
        'profileCompleted', COALESCE(p.profile_completed, false),
        'section', p.section,
        'category', p.category,
        'categoryName', p.category_name,
        'offeringTitle', p.offering_title,
        'specialities', p.specialities,
        'deliveryFormat', p.delivery_format,
        'area', p.area,
        'pincode', p.pincode,
        'city', p.city,
        'address', p.address,
        'website', p.website,
        'instagram', p.instagram,
        'ageMin', p.age_min,
        'ageMax', p.age_max,
        'priceMinInr', p.price_min_inr,
        'priceMaxInr', p.price_max_inr,
        'priceUnit', p.price_unit,
        'schedule', p.schedule,
        'totalSeats', p.total_seats,
        'seatsBooked', p.seats_booked,
        'remainingSeats', p.remaining_seats,
        'verificationStatus', COALESCE(p.verification_status, 'unverified'),
        'adminVerifiedAt', p.admin_verified_at,
        'certificationNotes', p.certification_notes,
        'isActive', COALESCE(p.is_active, true),
        'isBlocked', COALESCE(p.is_blocked, false),
        'blockedReason', p.blocked_reason,
        'blockedAt', p.blocked_at,
        'deletedAt', p.deleted_at,
        'createdAt', p.created_at,
        'bookingsCount', (
          SELECT count(*)::integer FROM public.activity_bookings ab
          WHERE ab.provider_account_id = p.id OR ab.provider_key = p.provider_key
        )
      ) AS provider_obj
    FROM public.activity_provider_accounts p
  ) ap_rows;

  -- 7D. Admin Notifications
  SELECT COALESCE(jsonb_agg(notif_obj ORDER BY created_at DESC), '[]'::jsonb)
  INTO v_notifications
  FROM (
    SELECT
      n.created_at,
      jsonb_build_object(
        'id', n.id,
        'recipientRole', n.recipient_role,
        'targetScope', n.target_scope,
        'targetEntityId', n.target_entity_id,
        'targetEntityLabel', n.target_entity_label,
        'title', n.title,
        'message', n.message,
        'priority', n.priority,
        'createdByName', n.created_by_name,
        'createdAt', n.created_at,
        'readCount', (
          SELECT count(*)::integer FROM public.admin_notification_reads r
          WHERE r.notification_id = n.id
        )
      ) AS notif_obj
    FROM public.admin_notifications n
    WHERE n.is_active = true
  ) n_rows;

  RETURN jsonb_build_object(
    'admin', jsonb_build_object(
      'id', v_admin.id,
      'fullName', v_admin.full_name,
      'email', v_admin.email,
      'role', v_admin.role
    ),
    'parents', v_parents,
    'tutors', v_tutors,
    'activityProviders', v_providers,
    'notifications', v_notifications
  );
END;
$$;

-- ============================================================================
-- 8. ADMIN VERIFICATION RPCs (TUTORS & ACTIVITY PROVIDERS)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_verify_tutor(
  p_session_token text,
  p_tutor_account_id uuid DEFAULT NULL,
  p_tutor_key text DEFAULT NULL,
  p_verified boolean DEFAULT true,
  p_notes text DEFAULT NULL,
  p_document_id uuid DEFAULT NULL,
  p_document_status text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin public.admin_accounts%ROWTYPE;
  v_clean_key text := trim(coalesce(p_tutor_key, ''));
  v_clean_notes text := NULLIF(trim(coalesce(p_notes, '')), '');
  v_next_kyc text;
BEGIN
  v_admin := public.require_valid_admin_session(p_session_token);

  IF p_tutor_account_id IS NOT NULL AND v_clean_key = '' THEN
    SELECT tutor_key INTO v_clean_key
    FROM public.tutor_accounts
    WHERE id = p_tutor_account_id;
  END IF;

  IF p_document_id IS NOT NULL AND p_document_status IN ('verified', 'rejected', 'pending') THEN
    UPDATE public.tutor_verification_documents
    SET
      verification_status = p_document_status,
      admin_notes = v_clean_notes,
      verified_at = CASE WHEN p_document_status = 'verified' THEN now() ELSE NULL END,
      updated_at = now()
    WHERE id = p_document_id;
  ELSE
    UPDATE public.tutor_verification_documents
    SET
      verification_status = CASE WHEN p_verified THEN 'verified' ELSE 'rejected' END,
      admin_notes = COALESCE(v_clean_notes, admin_notes),
      verified_at = CASE WHEN p_verified THEN now() ELSE NULL END,
      updated_at = now()
    WHERE (p_tutor_account_id IS NOT NULL AND tutor_account_id = p_tutor_account_id)
       OR (v_clean_key <> '' AND tutor_key = v_clean_key);
  END IF;

  v_next_kyc := CASE
    WHEN p_verified THEN 'verified'
    WHEN p_document_status = 'rejected' THEN 'rejected'
    ELSE 'pending'
  END;

  IF p_tutor_account_id IS NOT NULL THEN
    UPDATE public.tutor_accounts
    SET
      kyc_verification_status = v_next_kyc,
      updated_at = now()
    WHERE id = p_tutor_account_id;
  ELSIF v_clean_key <> '' THEN
    UPDATE public.tutor_accounts
    SET
      kyc_verification_status = v_next_kyc,
      updated_at = now()
    WHERE tutor_key = v_clean_key;
  END IF;

  IF v_clean_key <> '' THEN
    UPDATE public.tutors
    SET
      admin_verified_credentials = p_verified,
      verified_on_source = p_verified,
      updated_at = now()
    WHERE tutor_key = v_clean_key;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'tutorKey', v_clean_key,
    'adminVerifiedCredentials', p_verified,
    'kycVerificationStatus', v_next_kyc
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_verify_activity_provider(
  p_session_token text,
  p_provider_id uuid,
  p_verified boolean DEFAULT true,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin public.admin_accounts%ROWTYPE;
  v_status text := CASE WHEN p_verified THEN 'verified' ELSE 'unverified' END;
BEGIN
  v_admin := public.require_valid_admin_session(p_session_token);

  UPDATE public.activity_provider_accounts
  SET
    verification_status = v_status,
    admin_verified_at = CASE WHEN p_verified THEN now() ELSE NULL END,
    certification_notes = NULLIF(trim(coalesce(p_notes, '')), ''),
    updated_at = now()
  WHERE id = p_provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Activity provider not found.';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'providerId', p_provider_id,
    'verificationStatus', v_status
  );
END;
$$;

-- ============================================================================
-- 9. ADMIN BLOCK / UNBLOCK / SOFT-DELETE / RESTORE RPC
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_set_entity_status(
  p_session_token text,
  p_entity_type text,
  p_entity_id text,
  p_action text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin public.admin_accounts%ROWTYPE;
  v_clean_reason text := NULLIF(trim(coalesce(p_reason, '')), '');
BEGIN
  v_admin := public.require_valid_admin_session(p_session_token);

  IF p_entity_type NOT IN ('parent', 'tutor', 'activity_provider') THEN
    RAISE EXCEPTION 'Unsupported entity type.';
  END IF;
  IF p_action NOT IN ('block', 'unblock', 'soft_delete', 'restore') THEN
    RAISE EXCEPTION 'Unsupported moderation action.';
  END IF;

  IF p_entity_type = 'parent' THEN
    UPDATE public.users
    SET
      is_blocked = CASE
        WHEN p_action = 'block' THEN true
        WHEN p_action IN ('unblock', 'restore') THEN false
        ELSE is_blocked
      END,
      blocked_reason = CASE
        WHEN p_action = 'block' THEN v_clean_reason
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_reason
      END,
      blocked_at = CASE
        WHEN p_action = 'block' THEN now()
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_at
      END,
      deleted_at = CASE
        WHEN p_action = 'soft_delete' THEN now()
        WHEN p_action = 'restore' THEN NULL
        ELSE deleted_at
      END,
      updated_at = now()
    WHERE id::text = p_entity_id;

  ELSIF p_entity_type = 'tutor' THEN
    -- Update both `tutor_accounts` (if registered) and `tutors` (directory listing)
    UPDATE public.tutor_accounts
    SET
      is_blocked = CASE
        WHEN p_action = 'block' THEN true
        WHEN p_action IN ('unblock', 'restore') THEN false
        ELSE is_blocked
      END,
      blocked_reason = CASE
        WHEN p_action = 'block' THEN v_clean_reason
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_reason
      END,
      blocked_at = CASE
        WHEN p_action = 'block' THEN now()
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_at
      END,
      deleted_at = CASE
        WHEN p_action = 'soft_delete' THEN now()
        WHEN p_action = 'restore' THEN NULL
        ELSE deleted_at
      END,
      is_active = CASE
        WHEN p_action = 'soft_delete' THEN false
        WHEN p_action = 'restore' THEN true
        ELSE is_active
      END,
      session_token_hash = CASE
        WHEN p_action IN ('block', 'soft_delete') THEN NULL
        ELSE session_token_hash
      END,
      session_expires_at = CASE
        WHEN p_action IN ('block', 'soft_delete') THEN NULL
        ELSE session_expires_at
      END,
      updated_at = now()
    WHERE id::text = p_entity_id OR tutor_key = p_entity_id;

    UPDATE public.tutors
    SET
      is_blocked = CASE
        WHEN p_action = 'block' THEN true
        WHEN p_action IN ('unblock', 'restore') THEN false
        ELSE is_blocked
      END,
      blocked_reason = CASE
        WHEN p_action = 'block' THEN v_clean_reason
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_reason
      END,
      blocked_at = CASE
        WHEN p_action = 'block' THEN now()
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_at
      END,
      deleted_at = CASE
        WHEN p_action = 'soft_delete' THEN now()
        WHEN p_action = 'restore' THEN NULL
        ELSE deleted_at
      END,
      is_active = CASE
        WHEN p_action = 'soft_delete' THEN false
        WHEN p_action = 'restore' THEN true
        ELSE is_active
      END,
      updated_at = now()
    WHERE id::text = p_entity_id
       OR tutor_key = p_entity_id
       OR tutor_key IN (SELECT tutor_key FROM public.tutor_accounts WHERE id::text = p_entity_id);

  ELSIF p_entity_type = 'activity_provider' THEN
    UPDATE public.activity_provider_accounts
    SET
      is_blocked = CASE
        WHEN p_action = 'block' THEN true
        WHEN p_action IN ('unblock', 'restore') THEN false
        ELSE is_blocked
      END,
      blocked_reason = CASE
        WHEN p_action = 'block' THEN v_clean_reason
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_reason
      END,
      blocked_at = CASE
        WHEN p_action = 'block' THEN now()
        WHEN p_action IN ('unblock', 'restore') THEN NULL
        ELSE blocked_at
      END,
      deleted_at = CASE
        WHEN p_action = 'soft_delete' THEN now()
        WHEN p_action = 'restore' THEN NULL
        ELSE deleted_at
      END,
      is_active = CASE
        WHEN p_action = 'soft_delete' THEN false
        WHEN p_action = 'restore' THEN true
        ELSE is_active
      END,
      session_token_hash = CASE
        WHEN p_action IN ('block', 'soft_delete') THEN NULL
        ELSE session_token_hash
      END,
      session_expires_at = CASE
        WHEN p_action IN ('block', 'soft_delete') THEN NULL
        ELSE session_expires_at
      END,
      updated_at = now()
    WHERE id::text = p_entity_id OR provider_key = p_entity_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'entityType', p_entity_type,
    'entityId', p_entity_id,
    'action', p_action
  );
END;
$$;

-- ============================================================================
-- 10. ADMIN NOTIFICATION RPCs (CREATE, DELETE, FETCH FOR PORTALS, MARK READ)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_create_notification(
  p_session_token text,
  p_recipient_role text,
  p_target_scope text,
  p_target_entity_id text DEFAULT NULL,
  p_target_entity_label text DEFAULT NULL,
  p_title text DEFAULT '',
  p_message text DEFAULT '',
  p_priority text DEFAULT 'info'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin public.admin_accounts%ROWTYPE;
  v_clean_title text := trim(coalesce(p_title, ''));
  v_clean_msg text := trim(coalesce(p_message, ''));
  v_clean_priority text := CASE
    WHEN p_priority IN ('info', 'important', 'urgent') THEN p_priority
    ELSE 'info'
  END;
  v_row public.admin_notifications%ROWTYPE;
BEGIN
  v_admin := public.require_valid_admin_session(p_session_token);

  IF p_recipient_role NOT IN ('parent', 'tutor', 'activity_provider', 'all') THEN
    RAISE EXCEPTION 'Invalid recipient role.';
  END IF;
  IF p_target_scope NOT IN ('specific', 'all') THEN
    RAISE EXCEPTION 'Invalid target scope.';
  END IF;
  IF p_target_scope = 'specific' AND NULLIF(trim(coalesce(p_target_entity_id, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Please select a specific recipient.';
  END IF;
  IF v_clean_title = '' OR v_clean_msg = '' THEN
    RAISE EXCEPTION 'Notification title and message are required.';
  END IF;

  INSERT INTO public.admin_notifications (
    recipient_role,
    target_scope,
    target_entity_id,
    target_entity_label,
    title,
    message,
    priority,
    created_by_admin_id,
    created_by_name
  )
  VALUES (
    p_recipient_role,
    p_target_scope,
    CASE WHEN p_target_scope = 'specific' THEN trim(p_target_entity_id) ELSE NULL END,
    CASE WHEN p_target_scope = 'specific' THEN NULLIF(trim(coalesce(p_target_entity_label, '')), '') ELSE NULL END,
    v_clean_title,
    v_clean_msg,
    v_clean_priority,
    v_admin.id,
    v_admin.full_name
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'recipientRole', v_row.recipient_role,
    'targetScope', v_row.target_scope,
    'targetEntityId', v_row.target_entity_id,
    'targetEntityLabel', v_row.target_entity_label,
    'title', v_row.title,
    'message', v_row.message,
    'priority', v_row.priority,
    'createdByName', v_row.created_by_name,
    'createdAt', v_row.created_at,
    'readCount', 0
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_notification(
  p_session_token text,
  p_notification_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin public.admin_accounts%ROWTYPE;
BEGIN
  v_admin := public.require_valid_admin_session(p_session_token);

  UPDATE public.admin_notifications
  SET is_active = false
  WHERE id = p_notification_id;

  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.fetch_notifications_for_recipient(
  p_role text,
  p_entity_id text,
  p_secondary_id text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  recipient_role text,
  target_scope text,
  target_entity_id text,
  title text,
  message text,
  priority text,
  created_by_name text,
  created_at timestamptz,
  is_read boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_clean_role text := trim(coalesce(p_role, ''));
  v_clean_id text := trim(coalesce(p_entity_id, ''));
  v_clean_sec text := NULLIF(trim(coalesce(p_secondary_id, '')), '');
BEGIN
  IF v_clean_role NOT IN ('parent', 'tutor', 'activity_provider') THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    n.id,
    n.recipient_role,
    n.target_scope,
    n.target_entity_id,
    n.title,
    n.message,
    n.priority,
    n.created_by_name,
    n.created_at,
    EXISTS (
      SELECT 1
      FROM public.admin_notification_reads r
      WHERE r.notification_id = n.id
        AND r.reader_role = v_clean_role
        AND r.reader_entity_id = v_clean_id
    ) AS is_read
  FROM public.admin_notifications n
  WHERE n.is_active = true
    AND (
      (n.recipient_role = 'all' AND n.target_scope = 'all')
      OR (n.recipient_role = v_clean_role AND n.target_scope = 'all')
      OR (
        n.recipient_role = v_clean_role
        AND n.target_scope = 'specific'
        AND (
          n.target_entity_id = v_clean_id
          OR (v_clean_sec IS NOT NULL AND n.target_entity_id = v_clean_sec)
        )
      )
    )
  ORDER BY n.created_at DESC
  LIMIT 30;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_admin_notification_read(
  p_notification_id uuid,
  p_role text,
  p_entity_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_role NOT IN ('parent', 'tutor', 'activity_provider')
     OR NULLIF(trim(coalesce(p_entity_id, '')), '') IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.admin_notification_reads (notification_id, reader_role, reader_entity_id)
  VALUES (p_notification_id, p_role, trim(p_entity_id))
  ON CONFLICT (notification_id, reader_role, reader_entity_id) DO NOTHING;

  RETURN true;
END;
$$;

-- ============================================================================
-- 11. FUNCTION EXECUTION GRANTS
-- ============================================================================
REVOKE ALL ON FUNCTION public.require_valid_admin_session(text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.admin_has_any_account() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin_account(text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_admin_login(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sign_out_admin_session(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_fetch_dashboard_snapshot(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_verify_tutor(text, uuid, text, boolean, text, uuid, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_verify_activity_provider(text, uuid, boolean, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_entity_status(text, text, text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_notification(text, text, text, text, text, text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_notification(text, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fetch_notifications_for_recipient(text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_admin_notification_read(uuid, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fetch_public_activity_providers() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_parent_user_login(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_tutor_account_login(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_activity_provider_login(text, text) TO anon, authenticated, service_role;
