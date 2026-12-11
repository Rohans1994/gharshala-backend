import { embedUrlFor } from '../../lib/bunnyStream';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import type { ListLessonVideosQuery } from './lessonVideos.schemas';

const TABLE = 'lesson_videos';

export interface LessonVideoDto {
  id: string;
  subjectCode: string;
  lessonNumber: number;
  language: string;
  audience: 'kid' | 'parent';
  title: string;
  durationSeconds: number | null;
}

export interface LessonVideoPlayDto {
  id: string;
  title: string;
  embedUrl: string;
  expiresAt: string | null;
}

function isMissingTable(error: { code?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42703';
}

function toDto(r: Record<string, unknown>): LessonVideoDto {
  return {
    id: String(r.id),
    subjectCode: String(r.subject_code),
    lessonNumber: Number(r.lesson_number),
    language: String(r.language),
    audience: r.audience === 'parent' ? 'parent' : 'kid',
    title: String(r.title),
    durationSeconds: r.duration_seconds == null ? null : Number(r.duration_seconds),
  };
}

/** Published videos for one NIOS level and language. Empty (not an error) before the migration is applied. */
export async function listLessonVideos(query: ListLessonVideosQuery): Promise<{ videos: LessonVideoDto[] }> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('id, subject_code, lesson_number, language, audience, title, duration_seconds')
    .eq('stage_code', query.stageCode)
    .eq('language', query.language)
    .eq('status', 'published')
    .order('subject_code')
    .order('lesson_number');
  if (error) {
    if (isMissingTable(error)) {
      logger.warn({ err: error }, 'lesson_videos is missing; apply migration 20261214000037_lesson_videos.sql');
      return { videos: [] };
    }
    throw ApiError.fromSupabase(error, 'Could not load lesson videos.');
  }
  return { videos: (data ?? []).map((r) => toDto(r as Record<string, unknown>)) };
}

/** A player link for one published video, signed and short-lived when token authentication is configured. */
export async function getLessonVideoPlayback(videoId: string): Promise<LessonVideoPlayDto> {
  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('id, title, provider, provider_library_id, provider_video_id, status')
    .eq('id', videoId)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error)) throw ApiError.notFound('Video not found.');
    throw ApiError.fromSupabase(error, 'Could not load this video.');
  }
  if (!data || data.status !== 'published') throw ApiError.notFound('Video not found.');
  if (data.provider !== 'bunny') throw ApiError.notFound('Video not found.');

  const libraryId = String(data.provider_library_id || '');
  const embed = embedUrlFor(String(data.provider_video_id), libraryId || null);
  return { id: String(data.id), title: String(data.title), embedUrl: embed.embedUrl, expiresAt: embed.expiresAt };
}
