-- ============================================================================
-- Migration: 20261121000014_tutor_verification_documents.sql
-- Purpose:
--   1. Creates the private Supabase Storage bucket `tutor-verification-docs`
--      (public = false, 5 MB max, JPEG / PNG / WebP / PDF only) for tutor
--      Degree Certificates and Valid Government Identification Documents.
--   2. Creates `public.tutor_verification_documents` mapping each uploaded
--      bucket file (`storage_object_id` + `storage_path`) to the tutor's
--      `tutor_account_id` (`public.tutor_accounts.id`) and `tutor_key`
--      (`public.tutors.tutor_key`).
--   3. Adds direct document ID link columns (`degree_certificate_doc_id`,
--      `id_proof_type`, `id_proof_doc_id`, `kyc_verification_status`) on
--      `public.tutor_accounts` and verification link columns on `public.tutors`.
--   4. Enforces strict privacy:
--      - Bucket is PRIVATE (zero anon/public SELECT policies on storage.objects).
--      - `public.tutor_verification_documents` has deny-all RLS; tutors interact
--        strictly via session-verified SECURITY DEFINER RPCs.
--      - Admins inspect/approve documents via Supabase Dashboard Storage,
--        `public.admin_tutor_verification_overview`, or
--        `public.admin_review_tutor_verification_document(...)` (service_role).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. PRIVATE STORAGE BUCKET FOR TUTOR VERIFICATION DOCUMENTS
-- ============================================================================
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'tutor-verification-docs',
  'tutor-verification-docs',
  false,
  5242880, -- 5 MB maximum file size
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================================
-- 2. TUTOR VERIFICATION DOCUMENTS MAPPING TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.tutor_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tutor_account_id uuid NOT NULL REFERENCES public.tutor_accounts(id) ON DELETE CASCADE,
  tutor_key text NOT NULL REFERENCES public.tutors(tutor_key) ON DELETE CASCADE,
  document_category text NOT NULL
    CHECK (document_category IN ('degree_certificate', 'id_proof')),
  document_type text NOT NULL
    CHECK (char_length(trim(document_type)) > 0 AND char_length(document_type) <= 160),
  bucket_id text NOT NULL DEFAULT 'tutor-verification-docs'
    CHECK (bucket_id = 'tutor-verification-docs'),
  storage_object_id uuid REFERENCES storage.objects(id) ON DELETE SET NULL,
  storage_path text NOT NULL UNIQUE
    CHECK (char_length(trim(storage_path)) > 0 AND position('..' IN storage_path) = 0),
  original_file_name text NOT NULL
    CHECK (char_length(trim(original_file_name)) > 0 AND char_length(original_file_name) <= 255),
  mime_type text NOT NULL
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  file_size_bytes bigint NOT NULL
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  verification_status text NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  admin_notes text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tutor_verification_doc_category UNIQUE (tutor_account_id, document_category)
);

CREATE INDEX IF NOT EXISTS idx_tutor_verif_docs_account_id
  ON public.tutor_verification_documents (tutor_account_id);

CREATE INDEX IF NOT EXISTS idx_tutor_verif_docs_tutor_key
  ON public.tutor_verification_documents (tutor_key);

CREATE INDEX IF NOT EXISTS idx_tutor_verif_docs_status
  ON public.tutor_verification_documents (verification_status, uploaded_at DESC);

-- ============================================================================
-- 3. DIRECT DOCUMENT ID LINKS ON `public.tutor_accounts` & `public.tutors`
-- ============================================================================
ALTER TABLE public.tutor_accounts
  ADD COLUMN IF NOT EXISTS degree_certificate_doc_id uuid
    REFERENCES public.tutor_verification_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS id_proof_type text,
  ADD COLUMN IF NOT EXISTS id_proof_doc_id uuid
    REFERENCES public.tutor_verification_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS kyc_verification_status text NOT NULL DEFAULT 'unsubmitted';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_tutor_accounts_id_proof_type'
  ) THEN
    ALTER TABLE public.tutor_accounts
      ADD CONSTRAINT chk_tutor_accounts_id_proof_type
      CHECK (
        id_proof_type IS NULL OR id_proof_type IN (
          'Aadhaar Card',
          'Driving License',
          'Passport',
          'PAN Card',
          'Voter ID Card'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_tutor_accounts_kyc_status'
  ) THEN
    ALTER TABLE public.tutor_accounts
      ADD CONSTRAINT chk_tutor_accounts_kyc_status
      CHECK (
        kyc_verification_status IN ('unsubmitted', 'pending', 'verified', 'rejected')
      );
  END IF;
END $$;

-- Opaque FK IDs + admin verification flag on `public.tutors` (no PII or file paths exposed)
ALTER TABLE public.tutors
  ADD COLUMN IF NOT EXISTS degree_certificate_doc_id uuid
    REFERENCES public.tutor_verification_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS id_proof_doc_id uuid
    REFERENCES public.tutor_verification_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_verified_credentials boolean NOT NULL DEFAULT false;

-- ============================================================================
-- 4. STRICT RLS ON `public.tutor_verification_documents`
-- ============================================================================
ALTER TABLE public.tutor_verification_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny direct access to tutor_verification_documents"
  ON public.tutor_verification_documents;
CREATE POLICY "Deny direct access to tutor_verification_documents"
  ON public.tutor_verification_documents
  FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

-- ============================================================================
-- 5. SCOPED UPLOAD-ONLY STORAGE POLICY (ZERO PUBLIC/ANON READS!)
--    Because `public.tutor_accounts` has deny-all RLS, we validate the folder
--    prefix via a tiny SECURITY DEFINER helper that checks active tutor_key,
--    category subfolder, allowed extension, and blocks path traversal.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_valid_tutor_verification_upload_path(
  p_object_name text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parts text[];
  v_tutor_key text;
  v_category text;
  v_filename text;
BEGIN
  IF p_object_name IS NULL OR char_length(trim(p_object_name)) = 0 THEN
    RETURN false;
  END IF;

  IF position('..' IN p_object_name) > 0 OR left(p_object_name, 1) = '/' THEN
    RETURN false;
  END IF;

  v_parts := string_to_array(p_object_name, '/');
  IF coalesce(array_length(v_parts, 1), 0) <> 3 THEN
    RETURN false;
  END IF;

  v_tutor_key := v_parts[1];
  v_category := v_parts[2];
  v_filename := lower(v_parts[3]);

  IF v_category NOT IN ('degree_certificate', 'id_proof') THEN
    RETURN false;
  END IF;

  IF v_filename !~ '^[a-z0-9][a-z0-9._-]{2,120}\.(jpg|jpeg|png|webp|pdf)$' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.tutor_accounts ta
    WHERE ta.tutor_key = v_tutor_key
      AND ta.is_active = true
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_valid_tutor_verification_upload_path(text)
  TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "Tutors can upload verification docs to own folder"
  ON storage.objects;
CREATE POLICY "Tutors can upload verification docs to own folder"
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'tutor-verification-docs'
    AND public.is_valid_tutor_verification_upload_path(name)
  );

-- Explicitly ensure NO public/anon SELECT/UPDATE/DELETE policies exist on this bucket.
DROP POLICY IF EXISTS "Public read tutor verification docs" ON storage.objects;
DROP POLICY IF EXISTS "Anon read tutor verification docs" ON storage.objects;

-- ============================================================================
-- 6. RPC: UPSERT TUTOR VERIFICATION DOCUMENT MAPPING (SESSION-VERIFIED)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.upsert_tutor_verification_document(
  p_session_token text,
  p_document_category text,
  p_document_type text,
  p_bucket_id text,
  p_storage_path text,
  p_original_file_name text,
  p_mime_type text,
  p_file_size_bytes bigint
)
RETURNS TABLE (
  id uuid,
  tutor_account_id uuid,
  tutor_key text,
  document_category text,
  document_type text,
  bucket_id text,
  storage_object_id uuid,
  storage_path text,
  original_file_name text,
  mime_type text,
  file_size_bytes bigint,
  verification_status text,
  admin_notes text,
  uploaded_at timestamptz,
  verified_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, extensions
AS $$
#variable_conflict use_column
DECLARE
  v_token_hash text;
  v_acct public.tutor_accounts%ROWTYPE;
  v_clean_category text;
  v_clean_type text;
  v_clean_path text;
  v_clean_file_name text;
  v_expected_prefix text;
  v_object_id uuid;
  v_old_path text;
  v_saved public.tutor_verification_documents%ROWTYPE;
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

  v_clean_category := lower(trim(coalesce(p_document_category, '')));
  IF v_clean_category NOT IN ('degree_certificate', 'id_proof') THEN
    RAISE EXCEPTION 'Invalid document category. Allowed: degree_certificate, id_proof.';
  END IF;

  v_clean_type := left(trim(coalesce(p_document_type, '')), 160);
  IF v_clean_type = '' THEN
    RAISE EXCEPTION 'Document type is required.';
  END IF;

  IF v_clean_category = 'id_proof' AND v_clean_type NOT IN (
    'Aadhaar Card',
    'Driving License',
    'Passport',
    'PAN Card',
    'Voter ID Card'
  ) THEN
    RAISE EXCEPTION 'Invalid identification document type.';
  END IF;

  IF coalesce(p_bucket_id, '') <> 'tutor-verification-docs' THEN
    RAISE EXCEPTION 'Invalid storage bucket.';
  END IF;

  v_clean_path := trim(coalesce(p_storage_path, ''));
  v_expected_prefix := v_acct.tutor_key || '/' || v_clean_category || '/';
  IF position('..' IN v_clean_path) > 0
     OR left(v_clean_path, char_length(v_expected_prefix)) <> v_expected_prefix THEN
    RAISE EXCEPTION 'Invalid storage path for this tutor account.';
  END IF;

  IF p_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') THEN
    RAISE EXCEPTION 'Unsupported file type. Only JPEG, PNG, WebP, or PDF files are allowed.';
  END IF;

  IF p_file_size_bytes IS NULL OR p_file_size_bytes <= 0 OR p_file_size_bytes > 5242880 THEN
    RAISE EXCEPTION 'File size must be between 1 byte and 5 MB.';
  END IF;

  v_clean_file_name := left(regexp_replace(trim(coalesce(p_original_file_name, 'document')), '[^a-zA-Z0-9._ -]', '_', 'g'), 255);

  -- Resolve the uploaded storage.objects row ID (if uploaded to Supabase Storage)
  SELECT o.id INTO v_object_id
  FROM storage.objects o
  WHERE o.bucket_id = 'tutor-verification-docs'
    AND o.name = v_clean_path
  LIMIT 1;

  -- Check if replacing an earlier uploaded file so we can clean up the old bucket object
  SELECT d.storage_path INTO v_old_path
  FROM public.tutor_verification_documents d
  WHERE d.tutor_account_id = v_acct.id
    AND d.document_category = v_clean_category
  LIMIT 1;

  INSERT INTO public.tutor_verification_documents (
    tutor_account_id,
    tutor_key,
    document_category,
    document_type,
    bucket_id,
    storage_object_id,
    storage_path,
    original_file_name,
    mime_type,
    file_size_bytes,
    verification_status,
    admin_notes,
    uploaded_at,
    verified_at,
    updated_at
  )
  VALUES (
    v_acct.id,
    v_acct.tutor_key,
    v_clean_category,
    v_clean_type,
    'tutor-verification-docs',
    v_object_id,
    v_clean_path,
    v_clean_file_name,
    p_mime_type,
    p_file_size_bytes,
    'pending',
    NULL,
    now(),
    NULL,
    now()
  )
  ON CONFLICT (tutor_account_id, document_category) DO UPDATE SET
    document_type = EXCLUDED.document_type,
    storage_object_id = EXCLUDED.storage_object_id,
    storage_path = EXCLUDED.storage_path,
    original_file_name = EXCLUDED.original_file_name,
    mime_type = EXCLUDED.mime_type,
    file_size_bytes = EXCLUDED.file_size_bytes,
    verification_status = 'pending',
    admin_notes = NULL,
    uploaded_at = now(),
    verified_at = NULL,
    updated_at = now()
  RETURNING * INTO v_saved;

  -- Link the document UUID directly on `public.tutor_accounts` & `public.tutors`
  IF v_clean_category = 'degree_certificate' THEN
    UPDATE public.tutor_accounts
    SET degree_certificate_doc_id = v_saved.id,
        kyc_verification_status = 'pending',
        updated_at = now()
    WHERE id = v_acct.id;

    UPDATE public.tutors
    SET degree_certificate_doc_id = v_saved.id,
        admin_verified_credentials = false,
        updated_at = now()
    WHERE tutor_key = v_acct.tutor_key;
  ELSE
    UPDATE public.tutor_accounts
    SET id_proof_type = v_clean_type,
        id_proof_doc_id = v_saved.id,
        kyc_verification_status = 'pending',
        updated_at = now()
    WHERE id = v_acct.id;

    UPDATE public.tutors
    SET id_proof_doc_id = v_saved.id,
        admin_verified_credentials = false,
        updated_at = now()
    WHERE tutor_key = v_acct.tutor_key;
  END IF;

  -- Note: Superseded files in private bucket are cleaned up via Supabase Storage API
  -- (server.ts `/api/tutor/verification-docs/upload`) rather than direct SQL DELETE
  -- on storage.objects, which Supabase blocks via storage.protect_delete().

  RETURN QUERY
  SELECT
    v_saved.id,
    v_saved.tutor_account_id,
    v_saved.tutor_key,
    v_saved.document_category,
    v_saved.document_type,
    v_saved.bucket_id,
    v_saved.storage_object_id,
    v_saved.storage_path,
    v_saved.original_file_name,
    v_saved.mime_type,
    v_saved.file_size_bytes,
    v_saved.verification_status,
    v_saved.admin_notes,
    v_saved.uploaded_at,
    v_saved.verified_at;
END;
$$;

-- ============================================================================
-- 7. RPC: FETCH VERIFICATION DOCUMENTS FOR AUTHENTICATED TUTOR SESSION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fetch_tutor_verification_documents_for_session(
  p_session_token text
)
RETURNS TABLE (
  id uuid,
  tutor_account_id uuid,
  tutor_key text,
  document_category text,
  document_type text,
  bucket_id text,
  storage_object_id uuid,
  storage_path text,
  original_file_name text,
  mime_type text,
  file_size_bytes bigint,
  verification_status text,
  admin_notes text,
  uploaded_at timestamptz,
  verified_at timestamptz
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
    d.id,
    d.tutor_account_id,
    d.tutor_key,
    d.document_category,
    d.document_type,
    d.bucket_id,
    d.storage_object_id,
    d.storage_path,
    d.original_file_name,
    d.mime_type,
    d.file_size_bytes,
    d.verification_status,
    d.admin_notes,
    d.uploaded_at,
    d.verified_at
  FROM public.tutor_verification_documents d
  WHERE d.tutor_account_id = v_acct.id
  ORDER BY d.uploaded_at DESC;
END;
$$;

-- ============================================================================
-- 8. RPC: DELETE VERIFICATION DOCUMENT FOR AUTHENTICATED TUTOR SESSION
-- ============================================================================
CREATE OR REPLACE FUNCTION public.delete_tutor_verification_document_for_session(
  p_session_token text,
  p_document_category text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, extensions
AS $$
DECLARE
  v_token_hash text;
  v_acct public.tutor_accounts%ROWTYPE;
  v_clean_category text;
  v_deleted_path text;
  v_remaining integer;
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

  v_clean_category := lower(trim(coalesce(p_document_category, '')));
  IF v_clean_category NOT IN ('degree_certificate', 'id_proof') THEN
    RAISE EXCEPTION 'Invalid document category.';
  END IF;

  DELETE FROM public.tutor_verification_documents
  WHERE tutor_account_id = v_acct.id
    AND document_category = v_clean_category
  RETURNING storage_path INTO v_deleted_path;

  IF v_clean_category = 'degree_certificate' THEN
    UPDATE public.tutor_accounts
    SET degree_certificate_doc_id = NULL,
        updated_at = now()
    WHERE id = v_acct.id;

    UPDATE public.tutors
    SET degree_certificate_doc_id = NULL,
        admin_verified_credentials = false,
        updated_at = now()
    WHERE tutor_key = v_acct.tutor_key;
  ELSE
    UPDATE public.tutor_accounts
    SET id_proof_doc_id = NULL,
        id_proof_type = NULL,
        updated_at = now()
    WHERE id = v_acct.id;

    UPDATE public.tutors
    SET id_proof_doc_id = NULL,
        admin_verified_credentials = false,
        updated_at = now()
    WHERE tutor_key = v_acct.tutor_key;
  END IF;

  SELECT count(*) INTO v_remaining
  FROM public.tutor_verification_documents
  WHERE tutor_account_id = v_acct.id;

  IF v_remaining = 0 THEN
    UPDATE public.tutor_accounts
    SET kyc_verification_status = 'unsubmitted',
        updated_at = now()
    WHERE id = v_acct.id;
  END IF;

  -- Note: Actual object deletion from private bucket is handled via Supabase Storage API
  -- (server.ts `/api/tutor/verification-docs/:category`) because Supabase blocks direct
  -- SQL DELETE FROM storage.objects via storage.protect_delete().

  RETURN v_deleted_path;
END;
$$;

-- ============================================================================
-- 9. ADMIN-ONLY VERIFICATION RPC & AUDIT VIEW (SERVICE ROLE ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_review_tutor_verification_document(
  p_document_id uuid,
  p_status text,
  p_admin_notes text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc public.tutor_verification_documents%ROWTYPE;
  v_verified_count integer;
  v_rejected_count integer;
BEGIN
  IF p_status NOT IN ('pending', 'verified', 'rejected') THEN
    RAISE EXCEPTION 'Invalid status. Must be pending, verified, or rejected.';
  END IF;

  UPDATE public.tutor_verification_documents
  SET verification_status = p_status,
      admin_notes = NULLIF(trim(coalesce(p_admin_notes, '')), ''),
      verified_at = CASE WHEN p_status = 'verified' THEN now() ELSE NULL END,
      updated_at = now()
  WHERE id = p_document_id
  RETURNING * INTO v_doc;

  IF v_doc.id IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    count(*) FILTER (WHERE verification_status = 'verified'),
    count(*) FILTER (WHERE verification_status = 'rejected')
  INTO v_verified_count, v_rejected_count
  FROM public.tutor_verification_documents
  WHERE tutor_account_id = v_doc.tutor_account_id;

  UPDATE public.tutor_accounts
  SET kyc_verification_status = CASE
        WHEN v_rejected_count > 0 THEN 'rejected'
        WHEN v_verified_count >= 2 THEN 'verified'
        ELSE 'pending'
      END,
      updated_at = now()
  WHERE id = v_doc.tutor_account_id;

  UPDATE public.tutors
  SET admin_verified_credentials = (v_verified_count >= 2 AND v_rejected_count = 0),
      verified_on_source = CASE
        WHEN v_verified_count >= 2 AND v_rejected_count = 0 THEN true
        ELSE verified_on_source
      END,
      updated_at = now()
  WHERE tutor_key = v_doc.tutor_key;

  RETURN true;
END;
$$;

CREATE OR REPLACE VIEW public.admin_tutor_verification_overview AS
SELECT
  ta.id AS tutor_account_id,
  ta.tutor_key,
  ta.full_name,
  ta.email,
  ta.phone,
  t.qualification,
  ta.kyc_verification_status,
  t.admin_verified_credentials,
  d.id AS document_id,
  d.document_category,
  d.document_type,
  d.bucket_id,
  d.storage_object_id,
  d.storage_path,
  d.original_file_name,
  d.mime_type,
  d.file_size_bytes,
  d.verification_status AS document_status,
  d.admin_notes,
  d.uploaded_at,
  d.verified_at
FROM public.tutor_accounts ta
LEFT JOIN public.tutors t ON t.tutor_key = ta.tutor_key
LEFT JOIN public.tutor_verification_documents d ON d.tutor_account_id = ta.id
ORDER BY d.uploaded_at DESC NULLS LAST;

-- Permissions
GRANT EXECUTE ON FUNCTION public.upsert_tutor_verification_document(
  text, text, text, text, text, text, text, bigint
) TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.fetch_tutor_verification_documents_for_session(text)
  TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.delete_tutor_verification_document_for_session(text, text)
  TO anon, authenticated, service_role;

-- Lock admin RPC & overview strictly to service_role / postgres
REVOKE ALL ON FUNCTION public.admin_review_tutor_verification_document(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_tutor_verification_document(uuid, text, text)
  TO service_role;

REVOKE ALL ON public.admin_tutor_verification_overview
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_tutor_verification_overview
  TO service_role;
