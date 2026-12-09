/**
 * Uploads the landing-page walkthrough video, its English caption track and poster image
 * to the public Supabase Storage bucket `site-media` (see migration 20261130000026).
 *
 * Usage:
 *   npm run upload:landing-video -- "/path/to/GharShala_Demo_1080p.mp4"
 *
 * The caption track and poster are read from `seed/landing/`. Re-running replaces the
 * objects in place (upsert). Prints the public URLs to set in the UI's
 * `VITE_LANDING_VIDEO_URL`, `VITE_LANDING_VIDEO_CAPTIONS_URL`, `VITE_LANDING_VIDEO_POSTER_URL`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { supabaseAdmin } from '../src/lib/supabase';

const BUCKET = 'site-media';
const here = path.dirname(fileURLToPath(import.meta.url));
const seedDir = path.resolve(here, '../seed/landing');

const videoPath = process.argv[2];
if (!videoPath || !fs.existsSync(videoPath)) {
  console.error('Usage: npm run upload:landing-video -- "/path/to/video.mp4"');
  process.exit(1);
}

const files = [
  { local: videoPath, remote: 'landing/gharshala-demo-1080p.mp4', contentType: 'video/mp4' },
  { local: path.join(seedDir, 'gharshala-demo.en.vtt'), remote: 'landing/gharshala-demo.en.vtt', contentType: 'text/vtt' },
  { local: path.join(seedDir, 'gharshala-demo-poster.jpg'), remote: 'landing/gharshala-demo-poster.jpg', contentType: 'image/jpeg' },
];

async function ensureBucket() {
  const { data } = await supabaseAdmin.storage.getBucket(BUCKET);
  if (data) return;
  const { error } = await supabaseAdmin.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: 52_428_800,
    allowedMimeTypes: ['video/mp4', 'text/vtt', 'image/jpeg', 'image/png', 'image/webp'],
  });
  if (error) throw error;
  console.log(`Created public bucket "${BUCKET}".`);
}

async function main() {
  await ensureBucket();
  for (const f of files) {
    const body = fs.readFileSync(f.local);
    const { error } = await supabaseAdmin.storage.from(BUCKET).upload(f.remote, body, {
      contentType: f.contentType,
      cacheControl: '86400',
      upsert: true,
    });
    if (error) throw new Error(`Upload failed for ${f.remote}: ${error.message}`);
    const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(f.remote);
    console.log(`${f.remote} (${(body.length / 1024 / 1024).toFixed(2)} MB)\n  ${data.publicUrl}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
