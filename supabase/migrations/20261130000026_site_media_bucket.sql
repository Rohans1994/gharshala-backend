-- ============================================================================
-- Public `site-media` Storage bucket for marketing assets shown on the public
-- landing page (walkthrough video, caption tracks, poster images).
--
-- Public read only: objects are served from
--   <SUPABASE_URL>/storage/v1/object/public/site-media/<path>
-- Uploads happen exclusively from the backend with the service role
-- (`npm run upload:landing-video`); no client write policies are created.
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'site-media',
  'site-media',
  true,
  52428800, -- 50 MB
  ARRAY['video/mp4', 'text/vtt', 'image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
