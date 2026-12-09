/**
 * Authorisation helpers shared across modules. The service-role client bypasses RLS,
 * so every parent-scoped read/write MUST first prove the kid belongs to the caller.
 */
import { ApiError } from '../utils/ApiError';
import { isValidUuid, supabaseAdmin } from './supabase';

export interface OwnedKidRow {
  id: string;
  parent_id: string;
  family_id: string | null;
  name: string;
  [key: string]: unknown;
}

/** Throws 404 if the kid does not exist or does not belong to `parentId`. */
export async function assertKidOwnedByParent(kidId: string, parentId: string): Promise<OwnedKidRow> {
  if (!isValidUuid(kidId)) throw ApiError.notFound('Child profile not found.');
  const { data, error } = await supabaseAdmin
    .from('kids')
    .select('*')
    .eq('id', kidId)
    .eq('parent_id', parentId)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load child profile.');
  if (!data) throw ApiError.notFound('Child profile not found.');
  return data as OwnedKidRow;
}

/** Returns the ids of all kids owned by `parentId`. */
export async function listKidIdsForParent(parentId: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin.from('kids').select('id').eq('parent_id', parentId);
  if (error) throw ApiError.fromSupabase(error, 'Could not load child profiles.');
  return (data ?? []).map((r) => String(r.id));
}
