/**
 * Host activity log (table community_host_activity, migration 20261212000035): every action a
 * circle host takes, so admins can review hosts. Logging is best-effort and never fails the action.
 */
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';

type Row = Record<string, unknown>;

export type HostAction =
  | 'approve_request'
  | 'decline_request'
  | 'pin_post'
  | 'unpin_post'
  | 'remove_post'
  | 'restore_post'
  | 'remove_comment'
  | 'restore_comment'
  | 'edit_description'
  | 'create_meetup'
  | 'edit_meetup'
  | 'cancel_meetup';

export interface HostActivityDto {
  id: string;
  hostId: string;
  hostName: string;
  hostEmail: string | null;
  action: HostAction;
  targetType: string | null;
  targetId: string | null;
  summary: string | null;
  createdAt: string;
}

const isMissing = (error: { code?: string } | null | undefined) =>
  ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(String(error?.code));

export async function logHostAction(params: {
  circleId: string;
  hostId: string;
  action: HostAction;
  targetType?: 'member' | 'post' | 'comment' | 'meetup' | 'circle';
  targetId?: string;
  summary?: string | null;
}): Promise<void> {
  const summary = params.summary ? [...params.summary.replace(/\s+/g, ' ').trim()].slice(0, 300).join('') : null;
  const { error } = await supabaseAdmin.from('community_host_activity').insert({
    community_id: params.circleId,
    host_id: params.hostId,
    action: params.action,
    target_type: params.targetType ?? null,
    target_id: params.targetId ?? null,
    summary,
  });
  if (error) {
    if (isMissing(error)) logger.warn('host activity: table missing; apply migration 20261212000035');
    else logger.warn({ err: error }, 'host activity: could not log action');
  }
}

/** Admin: a circle's host activity, newest first. */
export async function listHostActivity(circleId: string, before?: string): Promise<{ items: HostActivityDto[]; nextCursor: string | null }> {
  let q = supabaseAdmin
    .from('community_host_activity')
    .select('id, host_id, action, target_type, target_id, summary, created_at')
    .eq('community_id', circleId)
    .order('created_at', { ascending: false })
    .limit(51);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) {
    if (isMissing(error)) throw ApiError.serviceUnavailable('The host activity log is being set up. Please try again a little later.');
    throw ApiError.fromSupabase(error, 'Could not load host activity.');
  }
  const rows = (data ?? []) as Row[];
  const page = rows.slice(0, 50);
  const hostIds = [...new Set(page.map((r) => String(r.host_id)))];
  const users = new Map<string, Row>();
  if (hostIds.length) {
    const { data: u } = await supabaseAdmin.from('users').select('id, full_name, email').in('id', hostIds);
    for (const row of (u ?? []) as Row[]) users.set(String(row.id), row);
  }
  return {
    items: page.map((r) => {
      const u = users.get(String(r.host_id));
      return {
        id: String(r.id),
        hostId: String(r.host_id),
        hostName: String(u?.full_name || u?.email || 'Host'),
        hostEmail: u?.email ? String(u.email) : null,
        action: r.action as HostAction,
        targetType: r.target_type ? String(r.target_type) : null,
        targetId: r.target_id ? String(r.target_id) : null,
        summary: r.summary ? String(r.summary) : null,
        createdAt: String(r.created_at),
      };
    }),
    nextCursor: rows.length > 50 ? String(page[page.length - 1].created_at) : null,
  };
}
