-- ============================================================================
-- Migration: 20261123000019_password_reset_rpcs.sql
-- Purpose:
--   Adds server-only (service_role) SECURITY DEFINER RPCs to securely reset
--   passwords after Brevo 6-digit Email OTP verification on the backend:
--     1. public.reset_tutor_account_password(p_email, p_raw_password)
--     2. public.reset_parent_user_password(p_email, p_encrypted_or_raw_password)
--     3. public.reset_activity_provider_password(p_email, p_raw_password)
--
-- Security Model:
--   - All three RPCs are REVOKED from PUBLIC, anon, and authenticated roles
--     and GRANTED strictly to service_role so browser clients can never call
--     them directly without passing the server-side Brevo OTP verification gate
--     in POST /api/auth/reset-password.
--   - All passwords are hashed with pgcrypto Blowfish (`gen_salt('bf', 10)`).
--   - Active tutor and activity provider session tokens are invalidated on reset.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. RPC: RESET TUTOR ACCOUNT PASSWORD (service_role ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reset_tutor_account_password(
  p_email text,
  p_raw_password text
)
RETURNS TABLE (
  account_id uuid,
  tutor_key text,
  full_name text,
  email text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_password text := trim(coalesce(p_raw_password, ''));
  v_updated public.tutor_accounts%ROWTYPE;
BEGIN
  IF v_clean_email = '' OR position('@' IN v_clean_email) = 0 THEN
    RAISE EXCEPTION 'Please enter a valid tutor email address.';
  END IF;

  IF char_length(v_clean_password) < 6 THEN
    RAISE EXCEPTION 'New password must be at least 6 characters.';
  END IF;

  UPDATE public.tutor_accounts
  SET
    encrypted_password = crypt(v_clean_password, gen_salt('bf', 10)),
    session_token_hash = NULL,
    session_expires_at = NULL,
    updated_at = now()
  WHERE lower(email) = v_clean_email
    AND is_active = true
  RETURNING * INTO v_updated;

  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'No active tutor account found for this email address.';
  END IF;

  RETURN QUERY
  SELECT
    v_updated.id,
    v_updated.tutor_key,
    v_updated.full_name,
    v_updated.email;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_tutor_account_password(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_tutor_account_password(text, text)
  TO service_role;

-- ============================================================================
-- 2. RPC: RESET PARENT ACCOUNT PASSWORD (service_role ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reset_parent_user_password(
  p_email text,
  p_encrypted_or_raw_password text
)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  email text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_password text := trim(coalesce(p_encrypted_or_raw_password, ''));
  v_updated public.users%ROWTYPE;
BEGIN
  IF v_clean_email = '' OR position('@' IN v_clean_email) = 0 THEN
    RAISE EXCEPTION 'Please enter a valid parent email address.';
  END IF;

  IF char_length(v_clean_password) < 6 THEN
    RAISE EXCEPTION 'New password must be at least 6 characters.';
  END IF;

  UPDATE public.users
  SET
    encrypted_password = crypt(v_clean_password, gen_salt('bf', 10)),
    updated_at = now()
  WHERE lower(email) = v_clean_email
  RETURNING * INTO v_updated;

  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'No parent account found for this email address.';
  END IF;

  RETURN QUERY
  SELECT
    v_updated.id,
    v_updated.full_name,
    v_updated.email;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_parent_user_password(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_parent_user_password(text, text)
  TO service_role;

-- ============================================================================
-- 3. RPC: RESET ACTIVITY PROVIDER ACCOUNT PASSWORD (service_role ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reset_activity_provider_password(
  p_email text,
  p_raw_password text
)
RETURNS TABLE (
  account_id uuid,
  provider_key text,
  owner_name text,
  business_name text,
  email text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_clean_email text := lower(trim(coalesce(p_email, '')));
  v_clean_password text := trim(coalesce(p_raw_password, ''));
  v_updated public.activity_provider_accounts%ROWTYPE;
BEGIN
  IF v_clean_email = '' OR position('@' IN v_clean_email) = 0 THEN
    RAISE EXCEPTION 'Please enter a valid activity provider email address.';
  END IF;

  IF char_length(v_clean_password) < 6 THEN
    RAISE EXCEPTION 'New password must be at least 6 characters.';
  END IF;

  UPDATE public.activity_provider_accounts
  SET
    encrypted_password = crypt(v_clean_password, gen_salt('bf', 10)),
    session_token_hash = NULL,
    session_expires_at = NULL,
    updated_at = now()
  WHERE email IS NOT NULL
    AND account_claimed = true
    AND lower(email) = v_clean_email
  RETURNING * INTO v_updated;

  IF v_updated.id IS NULL THEN
    RAISE EXCEPTION 'No activity provider account found for this email address.';
  END IF;

  RETURN QUERY
  SELECT
    v_updated.id,
    v_updated.provider_key,
    v_updated.owner_name,
    v_updated.business_name,
    v_updated.email;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_activity_provider_password(text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_activity_provider_password(text, text)
  TO service_role;
