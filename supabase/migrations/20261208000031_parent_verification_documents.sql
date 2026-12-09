-- ============================================================================
-- Parent identity verification (mirrors activity provider ID verification, migration 000025)
--
-- 1. Private Storage bucket `parent-verification-docs` (5 MB, JPEG/PNG/WebP/PDF).
-- 2. `public.parent_verification_documents`: one Government ID per parent (`users.id`).
-- 3. `public.users` verification columns. A parent is 'verified' once an admin approves the
--    ID document; uploading or removing a document sends the account back to review.
--    Verified parents will be able to join neighbourhood circles and meetups.
-- 4. Deny-all RLS: only the backend (service role) reads/writes; admins review through the
--    backend admin endpoints.
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'parent-verification-docs',
  'parent-verification-docs',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS admin_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_notes text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_verification_status_check'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_verification_status_check
      CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_verification_status ON public.users (verification_status);

CREATE TABLE IF NOT EXISTS public.parent_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  document_category text NOT NULL DEFAULT 'id_proof'
    CHECK (document_category IN ('id_proof')),
  document_type text NOT NULL
    CHECK (char_length(trim(document_type)) > 0 AND char_length(document_type) <= 160),
  bucket_id text NOT NULL DEFAULT 'parent-verification-docs'
    CHECK (bucket_id = 'parent-verification-docs'),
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
  CONSTRAINT uq_parent_verification_doc_category UNIQUE (parent_id, document_category)
);

CREATE INDEX IF NOT EXISTS idx_parent_verification_docs_parent
  ON public.parent_verification_documents (parent_id);

ALTER TABLE public.parent_verification_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Deny client access to parent verification documents"
  ON public.parent_verification_documents;
CREATE POLICY "Deny client access to parent verification documents"
  ON public.parent_verification_documents FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.parent_verification_documents FROM anon, authenticated;
