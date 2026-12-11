/**
 * Uploads lesson explainer videos to Bunny Stream and records them in `lesson_videos`
 * (migration 20261214000037). Videos appear in the Courses tab once Bunny has finished encoding.
 *
 * Usage:
 *   npm run upload:lesson-videos -- "<folder or file>" ["<folder or file>" ...] [options]
 *
 * Options:
 *   --exclude <text>  skip files whose name contains <text> (repeatable), e.g. --exclude _Child
 *   --language <xx>   spoken language code: en (default) or hi
 *   --dry-run         only show how files map to NIOS lessons; upload nothing
 *   --replace         upload again even if the lesson already has a video (the old Bunny video is deleted)
 *   --refresh         only check videos still processing and publish the finished ones
 *   --no-wait         do not wait for encoding (run again later with --refresh)
 *
 * File names: Level<A|B|C>_<Subject>_Ch<N>_<Chapter_Name>[_Child|_Remotion|_Parent].mp4
 * Needs BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY in .env.
 */
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../src/config/env';
import { bunnyApi, bunnyVideoState } from '../src/lib/bunnyStream';
import { supabaseAdmin } from '../src/lib/supabase';
import { SLM_BOOK_LESSON_COUNTS } from '../src/data/niosSlmBookCatalog';
import {
  findDuplicateLessons,
  parseLessonVideoFileName,
  type ParsedLessonVideoFile,
} from '../src/modules/lessonVideos/videoFiles';

const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|webm)$/i;
const LANGUAGE_NAMES: Record<string, string> = { hi: 'Hindi', en: 'English', mr: 'Marathi' };
const POLL_MS = 15_000;
const WAIT_LIMIT_MS = 45 * 60_000;

interface Options {
  inputs: string[];
  exclude: string[];
  language: string;
  dryRun: boolean;
  replace: boolean;
  refreshOnly: boolean;
  wait: boolean;
}

function parseArgs(argv: string[]): Options {
  const o: Options = { inputs: [], exclude: [], language: 'en', dryRun: false, replace: false, refreshOnly: false, wait: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--exclude') o.exclude.push(String(argv[++i] ?? '').toLowerCase());
    else if (a === '--language') o.language = String(argv[++i] ?? 'en').toLowerCase();
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--replace') o.replace = true;
    else if (a === '--refresh') o.refreshOnly = true;
    else if (a === '--no-wait') o.wait = false;
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else o.inputs.push(a);
  }
  if (!/^[a-z]{2}$/.test(o.language)) throw new Error('--language must be a 2-letter code such as en or hi');
  return o;
}

function collectFiles(inputs: string[]): string[] {
  const out: string[] = [];
  for (const input of inputs) {
    if (!fs.existsSync(input)) throw new Error(`Not found: ${input}`);
    const stat = fs.statSync(input);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(input).sort()) {
        if (VIDEO_EXT.test(name)) out.push(path.join(input, name));
      }
    } else out.push(input);
  }
  return out;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const lessonKey = (f: { subjectCode: string; lessonNumber: number; audience: string }) =>
  `${f.subjectCode} L${pad2(f.lessonNumber)}${f.audience === 'parent' ? ' (parent)' : ''}`;

function requireConfig() {
  const { libraryId, apiKey } = env.bunnyStream;
  if (!libraryId || !apiKey) {
    throw new Error('Set BUNNY_STREAM_LIBRARY_ID and BUNNY_STREAM_API_KEY in gharshala-backend/.env first.');
  }
  return { libraryId, api: bunnyApi(libraryId, apiKey) };
}

async function checkTable() {
  const { error } = await supabaseAdmin.from('lesson_videos').select('id').limit(1);
  if (error) {
    throw new Error(
      `lesson_videos table is not available (${error.message}). Apply supabase/migrations/20261214000037_lesson_videos.sql ` +
        "in the Supabase SQL editor, then run: notify pgrst, 'reload schema';"
    );
  }
}

/** Polls Bunny until the given videos finish encoding, then publishes them. */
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
      const { error } = await supabaseAdmin.from('lesson_videos').update(update).eq('id', row.id);
      if (error) throw new Error(`Could not update ${row.label}: ${error.message}`);
      console.log(`  ${state === 'finished' ? '✔ published' : '✖ FAILED   '} ${row.label}${state === 'finished' ? ` (${Math.round(v.length / 60)} min)` : ''}`);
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

async function printCoverage(subjectCodes: Set<string>, language: string) {
  if (subjectCodes.size === 0) return;
  const { data } = await supabaseAdmin
    .from('lesson_videos')
    .select('subject_code, lesson_number, audience, status')
    .in('subject_code', [...subjectCodes])
    .eq('language', language);
  console.log('\nCoverage (kid videos):');
  for (const code of [...subjectCodes].sort()) {
    const stage = `LEVEL_${code[0]}`;
    const count = SLM_BOOK_LESSON_COUNTS[stage]?.[code] ?? 0;
    const have = new Map(
      (data ?? []).filter((r) => r.subject_code === code && r.audience === 'kid').map((r) => [Number(r.lesson_number), String(r.status)])
    );
    const missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => !have.has(n));
    const published = [...have.values()].filter((s) => s === 'published').length;
    console.log(`  ${code}: ${published}/${count} published${missing.length ? ` · missing lessons ${missing.join(', ')}` : ''}`);
  }
}

async function refreshProcessing(language: string) {
  const { api } = requireConfig();
  await checkTable();
  const { data, error } = await supabaseAdmin
    .from('lesson_videos')
    .select('id, subject_code, lesson_number, audience, provider_video_id')
    .eq('provider', 'bunny')
    .eq('language', language)
    .eq('status', 'processing');
  if (error) throw new Error(error.message);
  if (!data?.length) {
    console.log('No videos are waiting for encoding.');
    return;
  }
  console.log(`Checking ${data.length} video(s) still encoding…`);
  await waitAndPublish(
    api,
    data.map((r) => ({ id: String(r.id), provider_video_id: String(r.provider_video_id), label: lessonKey({ subjectCode: String(r.subject_code), lessonNumber: Number(r.lesson_number), audience: String(r.audience) }) }))
  );
  await printCoverage(new Set(data.map((r) => String(r.subject_code))), language);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.refreshOnly) return refreshProcessing(opts.language);
  if (opts.inputs.length === 0) {
    console.error('Usage: npm run upload:lesson-videos -- "<folder or file>" [...] [--exclude _Child] [--dry-run]');
    process.exit(1);
  }

  // 1. Map files to NIOS lessons.
  const files = collectFiles(opts.inputs);
  const parsed: (ParsedLessonVideoFile & { fullPath: string })[] = [];
  const skipped: string[] = [];
  for (const full of files) {
    const name = path.basename(full);
    if (opts.exclude.some((x) => x && name.toLowerCase().includes(x))) {
      skipped.push(`${name} (excluded)`);
      continue;
    }
    const r = parseLessonVideoFileName(name);
    if (r.ok) parsed.push({ ...r.file, fullPath: full });
    else skipped.push(`${name} (${r.reason})`);
  }

  console.log(`Language: ${LANGUAGE_NAMES[opts.language] ?? opts.language}\n`);
  for (const f of [...parsed].sort((a, b) => a.subjectCode.localeCompare(b.subjectCode) || a.lessonNumber - b.lessonNumber)) {
    const mb = (fs.statSync(f.fullPath).size / 1048576).toFixed(1);
    console.log(`  ${lessonKey(f).padEnd(16)} ${f.title.padEnd(42)} ${mb.padStart(6)} MB  ${f.fileName}`);
  }
  if (skipped.length) console.log(`\nSkipped:\n${skipped.map((s) => `  - ${s}`).join('\n')}`);

  const dups = findDuplicateLessons(parsed);
  if (dups.length) {
    console.error('\nMore than one file for the same lesson. Keep one, or use --exclude:');
    for (const g of dups) console.error(`  ${lessonKey(g[0])}: ${g.map((f) => f.fileName).join(', ')}`);
    process.exit(1);
  }
  if (parsed.length === 0) {
    console.log('\nNo lesson video files found.');
    return;
  }
  if (opts.dryRun) {
    console.log(`\nDry run: ${parsed.length} file(s) would be uploaded. Nothing was changed.`);
    return;
  }

  // 2. Upload.
  const { libraryId, api } = requireConfig();
  await checkTable();
  const { data: existingRows, error: exErr } = await supabaseAdmin
    .from('lesson_videos')
    .select('id, subject_code, lesson_number, audience, status, provider, provider_video_id')
    .in('subject_code', [...new Set(parsed.map((f) => f.subjectCode))])
    .eq('language', opts.language);
  if (exErr) throw new Error(exErr.message);
  const existing = new Map((existingRows ?? []).map((r) => [lessonKey({ subjectCode: String(r.subject_code), lessonNumber: Number(r.lesson_number), audience: String(r.audience) }), r]));

  const toWait: { id: string; provider_video_id: string; label: string }[] = [];
  console.log('\nUploading to Bunny Stream library', libraryId);
  for (const f of parsed) {
    const label = lessonKey(f);
    const prev = existing.get(label);
    if (prev && !opts.replace && prev.status !== 'failed') {
      console.log(`  – ${label} already uploaded (${prev.status}); use --replace to upload again`);
      if (prev.status === 'processing') toWait.push({ id: String(prev.id), provider_video_id: String(prev.provider_video_id), label });
      continue;
    }

    const bunnyTitle = `${f.subjectCode} L${pad2(f.lessonNumber)} · ${f.title} (${LANGUAGE_NAMES[opts.language] ?? opts.language}${f.audience === 'parent' ? ', parent' : ''})`;
    process.stdout.write(`  ↑ ${label} ${f.title} … `);
    const created = await api.createVideo(bunnyTitle);
    await api.uploadVideo(created.guid, await fs.openAsBlob(f.fullPath));

    const row = {
      stage_code: f.stageCode,
      subject_code: f.subjectCode,
      lesson_number: f.lessonNumber,
      language: opts.language,
      audience: f.audience,
      title: f.title,
      provider: 'bunny',
      provider_library_id: libraryId,
      provider_video_id: created.guid,
      source_file_name: f.fileName,
      status: 'processing',
      duration_seconds: null,
      updated_at: new Date().toISOString(),
    };
    const { data: saved, error } = await supabaseAdmin
      .from('lesson_videos')
      .upsert(row, { onConflict: 'subject_code,lesson_number,language,audience' })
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

  // 3. Wait for encoding and publish.
  if (toWait.length && opts.wait) {
    console.log('\nWaiting for Bunny to finish encoding (usually a few minutes)…');
    await waitAndPublish(api, toWait);
  } else if (toWait.length) {
    console.log('\nNot waiting for encoding. Run again later with --refresh to publish the finished videos.');
  }
  await printCoverage(new Set(parsed.map((f) => f.subjectCode)), opts.language);
}

main().catch((err) => {
  console.error(`\n${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
