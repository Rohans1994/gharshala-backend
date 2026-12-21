/**
 * Uploads Science Lab how-to videos to Bunny Stream and records them in `science_lab_videos`
 * (migration 20261219000038). The app plays them through signed links from
 * GET /api/v1/science-labs/:slug/how-to/:language/play once Bunny has finished encoding.
 *
 * Usage (from gharshala-backend):
 *   npm run upload:lab-videos                      # every lab in ../gharshala-ui/public/labs
 *   npm run upload:lab-videos -- soil-water        # only these labs
 *   npm run upload:lab-videos -- --labs-dir <dir>  # another folder of labs
 *
 * Options:
 *   --dry-run   only list the videos found; upload nothing
 *   --replace   upload again even if the lab already has a video (the old Bunny video is deleted)
 *   --refresh   only check videos still processing and publish the finished ones
 *   --no-wait   do not wait for encoding (run again later with --refresh)
 *
 * Files: <labs-dir>/<slug>/howto-<language>.mp4, e.g. public/labs/soil-water/howto-hi.mp4.
 * The lab must already exist in `science_labs` (the migration adds the first three).
 * Needs BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY in .env.
 */
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../src/config/env';
import { bunnyApi, bunnyVideoState } from '../src/lib/bunnyStream';
import { supabaseAdmin } from '../src/lib/supabase';

const TABLE = 'science_lab_videos';
const FILE_RE = /^howto-([a-z]{2})\.mp4$/;
const LANGUAGE_NAMES: Record<string, string> = { hi: 'Hindi', en: 'English', mr: 'Marathi' };
const POLL_MS = 15_000;
const WAIT_LIMIT_MS = 30 * 60_000;

interface Options {
  labsDir: string;
  slugs: string[];
  dryRun: boolean;
  replace: boolean;
  refreshOnly: boolean;
  wait: boolean;
}

function parseArgs(argv: string[]): Options {
  const o: Options = {
    labsDir: path.resolve(process.cwd(), '../gharshala-ui/public/labs'),
    slugs: [],
    dryRun: false,
    replace: false,
    refreshOnly: false,
    wait: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--labs-dir') o.labsDir = path.resolve(String(argv[++i] ?? ''));
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--replace') o.replace = true;
    else if (a === '--refresh') o.refreshOnly = true;
    else if (a === '--no-wait') o.wait = false;
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else o.slugs.push(a);
  }
  return o;
}

interface LabVideoFile {
  slug: string;
  language: string;
  fullPath: string;
  fileName: string;
}

function collectFiles(o: Options): LabVideoFile[] {
  if (!fs.existsSync(o.labsDir)) throw new Error(`Labs folder not found: ${o.labsDir}`);
  const slugs = o.slugs.length ? o.slugs : fs.readdirSync(o.labsDir).filter((d) => fs.statSync(path.join(o.labsDir, d)).isDirectory()).sort();
  const out: LabVideoFile[] = [];
  for (const slug of slugs) {
    const dir = path.join(o.labsDir, slug);
    if (!fs.existsSync(dir)) throw new Error(`Lab folder not found: ${dir}`);
    for (const name of fs.readdirSync(dir).sort()) {
      const m = FILE_RE.exec(name);
      if (m) out.push({ slug, language: m[1], fullPath: path.join(dir, name), fileName: name });
    }
  }
  return out;
}

function requireConfig() {
  const { libraryId, apiKey } = env.bunnyStream;
  if (!libraryId || !apiKey) {
    throw new Error('Set BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY in gharshala-backend/.env first.');
  }
  return { libraryId, api: bunnyApi(libraryId, apiKey) };
}

const MIGRATION_HELP =
  "Apply supabase/migrations/20261219000038_science_labs.sql in the Supabase SQL editor, then run: notify pgrst, 'reload schema';";

async function loadLabs(): Promise<Map<string, { id: string; title: string }>> {
  const { data, error } = await supabaseAdmin.from('science_labs').select('id, slug, title_en');
  if (error) throw new Error(`science_labs table is not available (${error.message}). ${MIGRATION_HELP}`);
  return new Map((data ?? []).map((r) => [String(r.slug), { id: String(r.id), title: String(r.title_en) }]));
}

const labelOf = (slug: string, language: string) => `${slug} (${LANGUAGE_NAMES[language] ?? language})`;

async function waitAndPublish(api: ReturnType<typeof bunnyApi>, rows: { id: string; provider_video_id: string; label: string }[]) {
  const pending = new Map(rows.map((r) => [r.provider_video_id, r]));
  const started = Date.now();
  while (pending.size > 0) {
    for (const [videoId, row] of [...pending]) {
      const v = await api.getVideo(videoId);
      const state = bunnyVideoState(v);
      if (state === 'processing') continue;
      const update =
        state === 'finished'
          ? { status: 'published', duration_seconds: Math.round(v.length || 0), updated_at: new Date().toISOString() }
          : { status: 'failed', updated_at: new Date().toISOString() };
      const { error } = await supabaseAdmin.from(TABLE).update(update).eq('id', row.id);
      if (error) throw new Error(`Could not update ${row.label}: ${error.message}`);
      console.log(`  ${state === 'finished' ? '✔ published' : '✖ FAILED   '} ${row.label}${state === 'finished' ? ` (${Math.round(v.length || 0)} s)` : ''}`);
      pending.delete(videoId);
    }
    if (pending.size === 0) break;
    if (Date.now() - started > WAIT_LIMIT_MS) {
      console.log(`\n${pending.size} video(s) are still encoding. Run again later with --refresh to publish them.`);
      return;
    }
    console.log(`  … ${pending.size} still encoding, checking again in ${POLL_MS / 1000}s`);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

async function refreshProcessing() {
  const { api } = requireConfig();
  const labs = await loadLabs();
  const slugById = new Map([...labs].map(([slug, l]) => [l.id, slug]));
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('id, lab_id, language, provider_video_id')
    .eq('provider', 'bunny')
    .eq('status', 'processing');
  if (error) throw new Error(error.message);
  if (!data?.length) {
    console.log('No lab videos are waiting for encoding.');
    return;
  }
  console.log(`Checking ${data.length} video(s) still encoding…`);
  await waitAndPublish(
    api,
    data.map((r) => ({ id: String(r.id), provider_video_id: String(r.provider_video_id), label: labelOf(slugById.get(String(r.lab_id)) ?? String(r.lab_id), String(r.language)) }))
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.refreshOnly) return refreshProcessing();

  const files = collectFiles(opts);
  console.log(`Labs folder: ${opts.labsDir}\n`);
  for (const f of files) {
    const mb = (fs.statSync(f.fullPath).size / 1048576).toFixed(1);
    console.log(`  ${labelOf(f.slug, f.language).padEnd(32)} ${mb.padStart(6)} MB  ${f.fileName}`);
  }
  if (files.length === 0) {
    console.log('No howto-<language>.mp4 files found.');
    return;
  }
  if (opts.dryRun) {
    console.log(`\nDry run: ${files.length} file(s) would be uploaded. Nothing was changed.`);
    return;
  }

  const { libraryId, api } = requireConfig();
  const labs = await loadLabs();
  const unknown = [...new Set(files.map((f) => f.slug))].filter((s) => !labs.has(s));
  if (unknown.length) throw new Error(`These labs are not in science_labs yet: ${unknown.join(', ')}. Add a row for each first.`);

  const { data: existingRows, error: exErr } = await supabaseAdmin
    .from(TABLE)
    .select('id, lab_id, language, status, provider, provider_video_id')
    .in('lab_id', [...new Set(files.map((f) => labs.get(f.slug)!.id))]);
  if (exErr) throw new Error(exErr.message);
  const existing = new Map((existingRows ?? []).map((r) => [`${r.lab_id}:${r.language}`, r]));

  const toWait: { id: string; provider_video_id: string; label: string }[] = [];
  console.log('\nUploading to Bunny Stream library', libraryId);
  for (const f of files) {
    const lab = labs.get(f.slug)!;
    const label = labelOf(f.slug, f.language);
    const prev = existing.get(`${lab.id}:${f.language}`);
    if (prev && !opts.replace && prev.status !== 'failed') {
      console.log(`  – ${label} already uploaded (${prev.status}); use --replace to upload again`);
      if (prev.status === 'processing') toWait.push({ id: String(prev.id), provider_video_id: String(prev.provider_video_id), label });
      continue;
    }

    const title = `Science Lab · ${lab.title} · how to (${LANGUAGE_NAMES[f.language] ?? f.language})`;
    process.stdout.write(`  ↑ ${label} … `);
    const created = await api.createVideo(title);
    await api.uploadVideo(created.guid, await fs.openAsBlob(f.fullPath));

    const { data: saved, error } = await supabaseAdmin
      .from(TABLE)
      .upsert(
        {
          lab_id: lab.id,
          language: f.language,
          title,
          provider: 'bunny',
          provider_library_id: libraryId,
          provider_video_id: created.guid,
          source_file_name: f.fileName,
          status: 'processing',
          duration_seconds: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'lab_id,language' }
      )
      .select('id')
      .single();
    if (error || !saved) {
      await api.deleteVideo(created.guid).catch(() => undefined);
      throw new Error(`Could not save ${label}: ${error?.message ?? 'no row returned'}`);
    }
    console.log('uploaded');
    if (prev?.provider === 'bunny' && prev.provider_video_id && prev.provider_video_id !== created.guid) {
      await api.deleteVideo(String(prev.provider_video_id)).catch((err) => console.warn(`    (could not delete old Bunny video: ${err.message})`));
    }
    toWait.push({ id: String(saved.id), provider_video_id: created.guid, label });
  }

  if (toWait.length && opts.wait) {
    console.log('\nWaiting for Bunny to finish encoding (usually a minute or two for short videos)…');
    await waitAndPublish(api, toWait);
  } else if (toWait.length) {
    console.log('\nNot waiting for encoding. Run again later with --refresh to publish the finished videos.');
  }
  console.log('\nDone. Check playback in the Science Lab page before deleting the local how-to MP4s.');
}

main().catch((err) => {
  console.error(`\n${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
