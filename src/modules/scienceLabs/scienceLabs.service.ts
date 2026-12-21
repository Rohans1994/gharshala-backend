/**
 * Science Lab: interactive experiments (`science_labs`), their how-to videos on Bunny Stream
 * (`science_lab_videos`) and each child's results (`science_lab_attempts`).
 *
 * Visibility
 * ----------
 * - `public` experiments are listed for everyone and their how-to videos play for everyone.
 * - `members` experiments are listed, and their videos play, only for signed-in parents.
 * - Results are saved only for signed-in parents, for a child they own (`assertKidOwnedByParent`).
 */
import { embedUrlFor } from '../../lib/bunnyStream';
import { logger } from '../../lib/logger';
import { assertKidOwnedByParent } from '../../lib/ownership';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import type { CreateAttemptBody, ListLabsQuery } from './scienceLabs.schemas';

const LABS = 'science_labs';
const VIDEOS = 'science_lab_videos';
const ATTEMPTS = 'science_lab_attempts';

type Row = Record<string, unknown>;

export interface ScienceLabVideoDto {
  language: string;
  durationSeconds: number | null;
}

export interface ScienceLabDto {
  slug: string;
  stageCode: string;
  subjectCode: string;
  lessonNumber: number;
  title: { en: string; hi: string };
  source: { en: string; hi: string | null };
  blurb: { en: string; hi: string | null };
  skills: { en: string[]; hi: string[] };
  minutes: number;
  entryPath: string;
  visibility: 'public' | 'members';
  /** Published how-to videos, by language. */
  howTo: ScienceLabVideoDto[];
}

export interface HowToPlayDto {
  slug: string;
  language: string;
  title: string;
  embedUrl: string;
  expiresAt: string | null;
}

export interface LabProgressDto {
  slug: string;
  tests: number;
  testsCorrect: number;
  challenges: number;
  challengesCorrect: number;
  lastPlayedAt: string | null;
}

function isMissingTable(error: { code?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42703';
}

const MIGRATION_HINT = 'apply migration 20261219000038_science_labs.sql';
const strArr = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
const optStr = (v: unknown) => (v == null ? null : String(v));

export function toLabDto(r: Row, videos: Row[]): ScienceLabDto {
  return {
    slug: String(r.slug),
    stageCode: String(r.stage_code),
    subjectCode: String(r.subject_code),
    lessonNumber: Number(r.lesson_number),
    title: { en: String(r.title_en), hi: String(r.title_hi) },
    source: { en: String(r.source_en), hi: optStr(r.source_hi) },
    blurb: { en: String(r.blurb_en), hi: optStr(r.blurb_hi) },
    skills: { en: strArr(r.skills_en), hi: strArr(r.skills_hi) },
    minutes: Number(r.minutes),
    entryPath: String(r.entry_path),
    visibility: r.visibility === 'public' ? 'public' : 'members',
    howTo: videos
      .filter((v) => v.lab_id === r.id)
      .map((v) => ({ language: String(v.language), durationSeconds: v.duration_seconds == null ? null : Number(v.duration_seconds) }))
      .sort((a, b) => a.language.localeCompare(b.language)),
  };
}

/** Published experiments the caller may see (public ones for everyone; all for signed-in parents). */
export async function listScienceLabs(query: ListLabsQuery, isParent: boolean): Promise<{ labs: ScienceLabDto[] }> {
  let q = supabaseAdmin.from(LABS).select('*').eq('status', 'published');
  if (query.stageCode) q = q.eq('stage_code', query.stageCode);
  if (!isParent) q = q.eq('visibility', 'public');
  const { data, error } = await q.order('sort_order').order('slug');
  if (error) {
    if (isMissingTable(error)) {
      logger.warn({ err: error }, `science_labs is missing; ${MIGRATION_HINT}`);
      return { labs: [] };
    }
    throw ApiError.fromSupabase(error, 'Could not load experiments.');
  }
  const labs = (data ?? []) as Row[];
  if (labs.length === 0) return { labs: [] };

  const { data: vids, error: vErr } = await supabaseAdmin
    .from(VIDEOS)
    .select('lab_id, language, duration_seconds')
    .in('lab_id', labs.map((l) => String(l.id)))
    .eq('status', 'published');
  if (vErr && !isMissingTable(vErr)) throw ApiError.fromSupabase(vErr, 'Could not load experiment videos.');
  return { labs: labs.map((l) => toLabDto(l, (vids ?? []) as Row[])) };
}

/** Loads a published experiment the caller may open, or throws 404. */
async function loadVisibleLab(slug: string, isParent: boolean): Promise<Row> {
  const { data, error } = await supabaseAdmin.from(LABS).select('*').eq('slug', slug).maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw ApiError.notFound('Experiment not found.');
    throw ApiError.fromSupabase(error, 'Could not load this experiment.');
  }
  if (!data || data.status !== 'published') throw ApiError.notFound('Experiment not found.');
  if (data.visibility !== 'public' && !isParent) throw ApiError.notFound('Experiment not found.');
  return data as Row;
}

/** A signed, short-lived Bunny player link for an experiment's how-to video. */
export async function getHowToPlayback(slug: string, language: string, isParent: boolean): Promise<HowToPlayDto> {
  const lab = await loadVisibleLab(slug, isParent);
  const { data, error } = await supabaseAdmin
    .from(VIDEOS)
    .select('title, provider, provider_library_id, provider_video_id, status')
    .eq('lab_id', String(lab.id))
    .eq('language', language)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw ApiError.notFound('Video not found.');
    throw ApiError.fromSupabase(error, 'Could not load this video.');
  }
  if (!data || data.status !== 'published' || data.provider !== 'bunny') throw ApiError.notFound('Video not found.');
  const embed = embedUrlFor(String(data.provider_video_id), optStr(data.provider_library_id));
  return { slug, language, title: String(data.title), embedUrl: embed.embedUrl, expiresAt: embed.expiresAt };
}

/** Saves one result for a child of the signed-in parent. */
export async function saveAttempt(parentId: string, slug: string, body: CreateAttemptBody): Promise<{ id: string; createdAt: string }> {
  await assertKidOwnedByParent(body.kidId, parentId);
  const lab = await loadVisibleLab(slug, true);
  const { data, error } = await supabaseAdmin
    .from(ATTEMPTS)
    .insert({
      parent_id: parentId,
      kid_id: body.kidId,
      lab_id: String(lab.id),
      mode: body.mode,
      input: body.input ?? {},
      outcome: body.outcome ?? {},
      correct: body.correct ?? null,
    })
    .select('id, created_at')
    .single();
  if (error || !data) {
    if (error && isMissingTable(error)) throw ApiError.serviceUnavailable('Science Lab results are not set up yet.');
    throw ApiError.fromSupabase(error ?? { message: 'no row' }, 'Could not save this result.');
  }
  return { id: String(data.id), createdAt: String(data.created_at) };
}

/** Totals per experiment from a child's results. */
export function summariseAttempts(rows: Row[], slugById: Map<string, string>): LabProgressDto[] {
  const by = new Map<string, LabProgressDto>();
  for (const r of rows) {
    const slug = slugById.get(String(r.lab_id));
    if (!slug) continue;
    const p = by.get(slug) ?? { slug, tests: 0, testsCorrect: 0, challenges: 0, challengesCorrect: 0, lastPlayedAt: null };
    if (r.mode === 'challenge') {
      p.challenges++;
      if (r.correct === true) p.challengesCorrect++;
    } else {
      p.tests++;
      if (r.correct === true) p.testsCorrect++;
    }
    const at = String(r.created_at);
    if (!p.lastPlayedAt || at > p.lastPlayedAt) p.lastPlayedAt = at;
    by.set(slug, p);
  }
  return [...by.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Per-experiment progress for one child of the signed-in parent. */
export async function getKidProgress(parentId: string, kidId: string): Promise<{ progress: LabProgressDto[] }> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from(ATTEMPTS)
    .select('lab_id, mode, correct, created_at')
    .eq('kid_id', kidId)
    .order('created_at', { ascending: false })
    .limit(5000);
  if (error) {
    if (isMissingTable(error)) return { progress: [] };
    throw ApiError.fromSupabase(error, 'Could not load Science Lab progress.');
  }
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return { progress: [] };
  const { data: labs, error: lErr } = await supabaseAdmin
    .from(LABS)
    .select('id, slug')
    .in('id', [...new Set(rows.map((r) => String(r.lab_id)))]);
  if (lErr) throw ApiError.fromSupabase(lErr, 'Could not load Science Lab progress.');
  const slugById = new Map(((labs ?? []) as Row[]).map((l) => [String(l.id), String(l.slug)]));
  return { progress: summariseAttempts(rows, slugById) };
}
