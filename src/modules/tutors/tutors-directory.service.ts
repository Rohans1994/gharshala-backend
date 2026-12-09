/**
 * Public tutor directory (`public.tutors`). Only active, unblocked, non-deleted listings
 * are ever exposed publicly.
 */
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { mapTutorRow, type TutorProfileDto } from './tutors.mappers';

export async function listPublicTutors(): Promise<TutorProfileDto[]> {
  const { data, error } = await supabaseAdmin
    .from('tutors')
    .select('*')
    .eq('is_active', true)
    .eq('is_blocked', false)
    .is('deleted_at', null)
    .order('rating', { ascending: false })
    .order('experience_years', { ascending: false });
  if (error) throw ApiError.fromSupabase(error, 'Could not load the tutors directory.');
  return (data ?? []).map((row, idx) => mapTutorRow(row, 'directory', `tutor-${idx + 1}`));
}

export async function getPublicTutor(tutorKey: string): Promise<TutorProfileDto> {
  const { data, error } = await supabaseAdmin
    .from('tutors')
    .select('*')
    .eq('tutor_key', tutorKey)
    .eq('is_active', true)
    .eq('is_blocked', false)
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load tutor profile.');
  if (!data) throw ApiError.notFound('Tutor not found.');
  return mapTutorRow(data, 'portal', tutorKey);
}
