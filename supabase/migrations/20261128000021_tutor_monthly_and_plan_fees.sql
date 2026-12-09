-- ============================================================================
-- Migration: 20261128000021_tutor_monthly_and_plan_fees.sql
-- Purpose:
--   1. Adds explicit tutor pricing columns to `public.tutors` matching what
--      parents see on tutor cards and the booking modal:
--      - `monthly_fee_online_inr`   (Online / month)
--      - `monthly_fee_offline_inr`  (Offline / month)
--      - `trial_session_fee_inr`    (Session Plan: Trial Session 60 min)
--      - `weekly_recurring_fee_inr` (Session Plan: Weekly Recurring 2x/wk)
--      (Monthly Recurring 8x/month uses existing `monthly_pack_8_sessions_inr`)
--   2. Upgrades `public.update_tutor_account_and_listing` to persist these
--      fee fields securely from the authenticated Tutor Account screen.
-- ============================================================================

ALTER TABLE public.tutors
  ADD COLUMN IF NOT EXISTS monthly_fee_online_inr integer
    CHECK (monthly_fee_online_inr IS NULL OR monthly_fee_online_inr >= 0),
  ADD COLUMN IF NOT EXISTS monthly_fee_offline_inr integer
    CHECK (monthly_fee_offline_inr IS NULL OR monthly_fee_offline_inr >= 0),
  ADD COLUMN IF NOT EXISTS trial_session_fee_inr integer
    CHECK (trial_session_fee_inr IS NULL OR trial_session_fee_inr >= 0),
  ADD COLUMN IF NOT EXISTS weekly_recurring_fee_inr integer
    CHECK (weekly_recurring_fee_inr IS NULL OR weekly_recurring_fee_inr >= 0);

-- Drop previous 29-argument signature so there is no ambiguous overload
DROP FUNCTION IF EXISTS public.update_tutor_account_and_listing(
  text, text, text, text, text, integer,
  text[], text[], text[], text[], text[],
  text, text, text, text, text, integer,
  text, integer, integer, integer, integer, integer,
  jsonb, text, boolean, text[], jsonb, boolean
);

-- Drop 33-argument signature if re-running idempotently
DROP FUNCTION IF EXISTS public.update_tutor_account_and_listing(
  text, text, text, text, text, integer,
  text[], text[], text[], text[], text[],
  text, text, text, text, text, integer,
  text, integer, integer, integer, integer, integer,
  jsonb, text, boolean, text[], jsonb, boolean,
  integer, integer, integer, integer
);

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
  p_is_active boolean DEFAULT true,
  p_monthly_fee_online_inr integer DEFAULT NULL,
  p_monthly_fee_offline_inr integer DEFAULT NULL,
  p_trial_session_fee_inr integer DEFAULT NULL,
  p_weekly_recurring_fee_inr integer DEFAULT NULL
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
    monthly_fee_online_inr,
    monthly_fee_offline_inr,
    trial_session_fee_inr,
    weekly_recurring_fee_inr,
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
    CASE WHEN p_monthly_fee_online_inr IS NOT NULL THEN greatest(0, p_monthly_fee_online_inr) ELSE NULL END,
    CASE WHEN p_monthly_fee_offline_inr IS NOT NULL THEN greatest(0, p_monthly_fee_offline_inr) ELSE NULL END,
    CASE WHEN p_trial_session_fee_inr IS NOT NULL THEN greatest(0, p_trial_session_fee_inr) ELSE NULL END,
    CASE WHEN p_weekly_recurring_fee_inr IS NOT NULL THEN greatest(0, p_weekly_recurring_fee_inr) ELSE NULL END,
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
    monthly_fee_online_inr = EXCLUDED.monthly_fee_online_inr,
    monthly_fee_offline_inr = EXCLUDED.monthly_fee_offline_inr,
    trial_session_fee_inr = EXCLUDED.trial_session_fee_inr,
    weekly_recurring_fee_inr = EXCLUDED.weekly_recurring_fee_inr,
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

GRANT EXECUTE ON FUNCTION public.update_tutor_account_and_listing(
  text, text, text, text, text, integer,
  text[], text[], text[], text[], text[],
  text, text, text, text, text, integer,
  text, integer, integer, integer, integer, integer,
  jsonb, text, boolean, text[], jsonb, boolean,
  integer, integer, integer, integer
) TO anon, authenticated, service_role;
