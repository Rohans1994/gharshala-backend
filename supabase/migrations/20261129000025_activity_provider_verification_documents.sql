-- ============================================================================
-- Activity provider identity verification documents (mirrors tutor KYC, migration 000014)
--
-- 1. Private Storage bucket `activity-provider-verification-docs` (5 MB, JPEG/PNG/WebP/PDF).
-- 2. `public.activity_provider_verification_documents`: one row per provider + category,
--    mapping the uploaded file to `activity_provider_accounts.id`.
-- 3. Deny-all RLS: only the backend (service role) reads/writes; admins review via the
--    backend admin endpoints, which then set `activity_provider_accounts.verification_status`
--    (the Verified tick on parent activity cards).
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'activity-provider-verification-docs',
  'activity-provider-verification-docs',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE TABLE IF NOT EXISTS public.activity_provider_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_account_id uuid NOT NULL REFERENCES public.activity_provider_accounts(id) ON DELETE CASCADE,
  provider_key text NOT NULL,
  document_category text NOT NULL DEFAULT 'id_proof'
    CHECK (document_category IN ('id_proof')),
  document_type text NOT NULL
    CHECK (char_length(trim(document_type)) > 0 AND char_length(document_type) <= 160),
  bucket_id text NOT NULL DEFAULT 'activity-provider-verification-docs'
    CHECK (bucket_id = 'activity-provider-verification-docs'),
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
  CONSTRAINT uq_provider_verification_doc_category UNIQUE (provider_account_id, document_category)
);

CREATE INDEX IF NOT EXISTS idx_provider_verification_docs_account
  ON public.activity_provider_verification_documents (provider_account_id);

ALTER TABLE public.activity_provider_verification_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny client access to provider verification documents"
  ON public.activity_provider_verification_documents;
CREATE POLICY "Deny client access to provider verification documents"
  ON public.activity_provider_verification_documents FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.activity_provider_verification_documents FROM anon, authenticated;
