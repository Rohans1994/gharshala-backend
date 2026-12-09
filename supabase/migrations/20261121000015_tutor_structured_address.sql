-- ============================================================================
-- Migration: 20261121000015_tutor_structured_address.sql
-- Purpose:
--   1. Adds structured e-commerce-style address columns to `public.tutor_accounts`
--      (`address_line1`, `address_line2`, `landmark`, `area`, `pincode`, `city`,
--      `state`) so tutors can store their full residential / teaching-space address
--      while only Area/Locality, City, and PIN Code are shown publicly on
--      `public.tutors` parent cards.
--   2. Exposes session-verified SECURITY DEFINER RPCs to fetch & save the
--      authenticated tutor's structured address.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

ALTER TABLE public.tutor_accounts
  ADD COLUMN IF NOT EXISTS address_line1 text,
  ADD COLUMN IF NOT EXISTS address_line2 text,
  ADD COLUMN IF NOT EXISTS landmark text,
  ADD COLUMN IF NOT EXISTS area text,
  ADD COLUMN IF NOT EXISTS pincode text,
  ADD COLUMN IF NOT EXISTS city text DEFAULT 'Mumbai',
  ADD COLUMN IF NOT EXISTS state text DEFAULT 'Maharashtra';

-- Fetch structured address for the logged-in tutor session
CREATE OR REPLACE FUNCTION public.fetch_tutor_address_for_session(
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
  v_acct public.tutor_accounts%ROWTYPE;
BEGIN
  IF p_session_token IS NULL OR trim(p_session_token) = '' THEN
    RAISE EXCEPTION 'Unauthorized: missing tutor session token.';
  END IF;

  v_token_hash := encode(digest(p_session_token, 'sha256'), 'hex');
  SELECT * INTO v_acct
  FROM public.tutor_accounts
  WHERE session_token_hash = v_token_hash
    AND session_expires_at > now()
    AND is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Tutor session expired or invalid. Please log in again.';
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

-- Save structured address for the logged-in tutor session
CREATE OR REPLACE FUNCTION public.save_tutor_address_for_session(
  p_session_token text,
  p_address_line1 text DEFAULT NULL,
  p_address_line2 text DEFAULT NULL,
  p_landmark text DEFAULT NULL,
  p_area text DEFAULT NULL,
  p_pincode text DEFAULT NULL,
  p_city text DEFAULT 'Mumbai',
  p_state text DEFAULT 'Maharashtra'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token_hash text;
  v_acct public.tutor_accounts%ROWTYPE;
BEGIN
  IF p_session_token IS NULL OR trim(p_session_token) = '' THEN
    RAISE EXCEPTION 'Unauthorized: missing tutor session token.';
  END IF;

  v_token_hash := encode(digest(p_session_token, 'sha256'), 'hex');
  SELECT * INTO v_acct
  FROM public.tutor_accounts
  WHERE session_token_hash = v_token_hash
    AND session_expires_at > now()
    AND is_active = true
  LIMIT 1;

  IF v_acct.id IS NULL THEN
    RAISE EXCEPTION 'Tutor session expired or invalid. Please log in again.';
  END IF;

  UPDATE public.tutor_accounts
  SET
    address_line1 = NULLIF(left(trim(coalesce(p_address_line1, '')), 200), ''),
    address_line2 = NULLIF(left(trim(coalesce(p_address_line2, '')), 200), ''),
    landmark = NULLIF(left(trim(coalesce(p_landmark, '')), 160), ''),
    area = NULLIF(left(trim(coalesce(p_area, '')), 120), ''),
    pincode = NULLIF(regexp_replace(coalesce(p_pincode, ''), '[^0-9]', '', 'g'), ''),
    city = COALESCE(NULLIF(left(trim(coalesce(p_city, '')), 100), ''), 'Mumbai'),
    state = COALESCE(NULLIF(left(trim(coalesce(p_state, '')), 100), ''), 'Maharashtra'),
    updated_at = now()
  WHERE id = v_acct.id;

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fetch_tutor_address_for_session(text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.save_tutor_address_for_session(
  text, text, text, text, text, text, text, text
) TO anon, authenticated, service_role;
