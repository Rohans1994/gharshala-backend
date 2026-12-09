/**
 * In-app circle notifications (table community_notifications, migration 20261212000035).
 *
 * Creating notifications is best-effort: it never fails the action that triggered it (a missing
 * table or a database hiccup is logged and ignored). `dedupe_key` prevents duplicates (meetup
 * reminders, "new circle near you"); "new posts" notifications are grouped per circle while unread.
 *
 * Also runs the day-before meetup reminder job (`startCircleNotificationJobs`, every 15 minutes).
 */
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';

type Row = Record<string, unknown>;

export type NotificationType =
  | 'join_approved'
  | 'join_declined'
  | 'new_posts'
  | 'post_comment'
  | 'thread_reply'
  | 'post_removed'
  | 'new_meetup'
  | 'meetup_updated'
  | 'meetup_cancelled'
  | 'waitlist_promoted'
  | 'meetup_reminder'
  | 'new_circle_nearby';

export type NotificationLinkTab = 'circles' | 'posts' | 'meetups' | 'members';

export interface NewNotification {
  parentId: string;
  type: NotificationType;
  circleId?: string | null;
  postId?: string | null;
  meetupId?: string | null;
  title: string;
  body?: string | null;
  linkTab: NotificationLinkTab;
  dedupeKey?: string;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  circleId: string | null;
  circleName: string | null;
  postId: string | null;
  meetupId: string | null;
  title: string;
  body: string | null;
  linkTab: NotificationLinkTab;
  read: boolean;
  createdAt: string;
}

const isMissing = (error: { code?: string } | null | undefined) =>
  ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(String(error?.code));

let warnedMissing = false;
function warnMissing(error: unknown) {
  if (warnedMissing) return;
  warnedMissing = true;
  logger.warn({ err: error }, 'notifications: table missing; apply migration 20261212000035');
}

const clip = (text: string | null | undefined, max: number) => {
  if (!text) return null;
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
};

/** Insert notifications (best-effort). Duplicates by dedupe key are ignored. */
export async function notify(items: NewNotification[]): Promise<void> {
  const rows = items
    .filter((n) => n.parentId)
    .map((n) => ({
      parent_id: n.parentId,
      type: n.type,
      circle_id: n.circleId ?? null,
      post_id: n.postId ?? null,
      meetup_id: n.meetupId ?? null,
      title: clip(n.title, 200) ?? '',
      body: clip(n.body, 500),
      link_tab: n.linkTab,
      dedupe_key: n.dedupeKey ?? null,
    }));
  if (rows.length === 0) return;
  try {
    const keyed = rows.filter((r) => r.dedupe_key);
    const plain = rows.filter((r) => !r.dedupe_key);
    for (let i = 0; i < plain.length; i += 500) {
      const { error } = await supabaseAdmin.from('community_notifications').insert(plain.slice(i, i + 500));
      if (error) throw error;
    }
    for (let i = 0; i < keyed.length; i += 500) {
      const { error } = await supabaseAdmin
        .from('community_notifications')
        .upsert(keyed.slice(i, i + 500), { onConflict: 'dedupe_key', ignoreDuplicates: true });
      if (error) throw error;
    }
  } catch (err) {
    if (isMissing(err as { code?: string })) warnMissing(err);
    else logger.warn({ err }, 'notifications: could not create notifications');
  }
}

/** Active members of a circle (optionally excluding some parents). */
export async function activeMemberIds(circleId: string, exclude: string[] = []): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('community_members')
    .select('parent_id')
    .eq('community_id', circleId)
    .eq('status', 'active');
  if (error) {
    logger.warn({ err: error }, 'notifications: could not load circle members');
    return [];
  }
  const skip = new Set(exclude);
  return ((data ?? []) as Row[]).map((r) => String(r.parent_id)).filter((id) => !skip.has(id));
}

/** Families with a given RSVP status for a meetup. */
export async function meetupRsvpParentIds(meetupId: string, statuses: string[]): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('community_meetup_rsvps')
    .select('parent_id')
    .eq('meetup_id', meetupId)
    .in('status', statuses);
  if (error) {
    logger.warn({ err: error }, 'notifications: could not load meetup RSVPs');
    return [];
  }
  return ((data ?? []) as Row[]).map((r) => String(r.parent_id));
}

/**
 * "New posts in <circle>": one notification per member per circle while unread. A member who
 * already has an unread one gets it updated (count + latest author) and moved to the top.
 */
export async function notifyNewPost(params: { circleId: string; circleName: string; postId: string; authorId: string; authorName: string; preview: string }) {
  try {
    const members = await activeMemberIds(params.circleId, [params.authorId]);
    if (members.length === 0) return;
    const { data, error } = await supabaseAdmin
      .from('community_notifications')
      .select('id, parent_id, group_count')
      .eq('type', 'new_posts')
      .eq('circle_id', params.circleId)
      .is('read_at', null)
      .in('parent_id', members);
    if (error) throw error;
    const existing = new Map(((data ?? []) as Row[]).map((r) => [String(r.parent_id), r]));
    const now = new Date().toISOString();
    for (const row of existing.values()) {
      const count = Number(row.group_count ?? 1) + 1;
      const { error: updErr } = await supabaseAdmin
        .from('community_notifications')
        .update({
          group_count: count,
          title: `${count} new posts in ${params.circleName}`,
          body: clip(`Latest from ${params.authorName}: ${params.preview}`, 500),
          post_id: params.postId,
          created_at: now,
          updated_at: now,
        })
        .eq('id', String(row.id));
      if (updErr) throw updErr;
    }
    await notify(
      members
        .filter((id) => !existing.has(id))
        .map((parentId) => ({
          parentId,
          type: 'new_posts' as const,
          circleId: params.circleId,
          postId: params.postId,
          title: `New post in ${params.circleName}`,
          body: `${params.authorName}: ${params.preview}`,
          linkTab: 'posts' as const,
        }))
    );
  } catch (err) {
    if (isMissing(err as { code?: string })) warnMissing(err);
    else logger.warn({ err }, 'notifications: could not notify new post');
  }
}

/** Registered parents whose PIN code a newly activated circle covers (and who aren't in it yet). */
export async function notifyNewCircleNearby(params: { circleId: string; circleName: string }) {
  try {
    const pins: string[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseAdmin
        .from('community_pincodes')
        .select('pincode')
        .eq('community_id', params.circleId)
        .range(from, from + 999);
      if (error) throw error;
      pins.push(...((data ?? []) as Row[]).map((r) => String(r.pincode)));
      if (!data || data.length < 1000) break;
    }
    if (pins.length === 0) return;
    const parents: string[] = [];
    for (let i = 0; i < pins.length; i += 300) {
      const { data, error } = await supabaseAdmin
        .from('users')
        .select('id')
        .in('pincode', pins.slice(i, i + 300))
        .is('deleted_at', null)
        .eq('is_blocked', false);
      if (error) throw error;
      parents.push(...((data ?? []) as Row[]).map((r) => String(r.id)));
    }
    if (parents.length === 0) return;
    const { data: existing } = await supabaseAdmin
      .from('community_members')
      .select('parent_id')
      .eq('community_id', params.circleId)
      .in('status', ['active', 'pending', 'removed']);
    const skip = new Set(((existing ?? []) as Row[]).map((r) => String(r.parent_id)));
    await notify(
      parents
        .filter((id) => !skip.has(id))
        .map((parentId) => ({
          parentId,
          type: 'new_circle_nearby' as const,
          circleId: params.circleId,
          title: `A new circle opened near you: ${params.circleName}`,
          body: 'Homeschooling families near your PIN code can now join. Take a look in Community.',
          linkTab: 'circles' as const,
          dedupeKey: `new_circle:${params.circleId}:${parentId}`,
        }))
    );
  } catch (err) {
    if (isMissing(err as { code?: string })) warnMissing(err);
    else logger.warn({ err }, 'notifications: could not notify new circle');
  }
}

// ---------------------------------------------------------------------------------------------
// Reading (parent)
// ---------------------------------------------------------------------------------------------

const PAGE = 30;

function unavailable(error: unknown): never {
  warnMissing(error);
  throw ApiError.serviceUnavailable('Notifications are being set up. Please try again a little later.');
}

export async function unreadCount(parentId: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from('community_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('parent_id', parentId)
    .is('read_at', null);
  if (error) {
    if (isMissing(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load notifications.');
  }
  return count ?? 0;
}

export async function listNotifications(
  parentId: string,
  before?: string
): Promise<{ items: NotificationDto[]; unreadCount: number; nextCursor: string | null }> {
  let q = supabaseAdmin
    .from('community_notifications')
    .select('id, type, circle_id, post_id, meetup_id, title, body, link_tab, read_at, created_at')
    .eq('parent_id', parentId)
    .order('created_at', { ascending: false })
    .limit(PAGE + 1);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) {
    if (isMissing(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load notifications.');
  }
  const rows = (data ?? []) as Row[];
  const page = rows.slice(0, PAGE);
  const circleIds = [...new Set(page.map((r) => r.circle_id).filter(Boolean).map(String))];
  const names = new Map<string, string>();
  if (circleIds.length) {
    const { data: circles } = await supabaseAdmin.from('communities').select('id, name').in('id', circleIds);
    for (const c of (circles ?? []) as Row[]) names.set(String(c.id), String(c.name));
  }
  return {
    items: page.map((r) => ({
      id: String(r.id),
      type: r.type as NotificationType,
      circleId: r.circle_id ? String(r.circle_id) : null,
      circleName: r.circle_id ? names.get(String(r.circle_id)) ?? null : null,
      postId: r.post_id ? String(r.post_id) : null,
      meetupId: r.meetup_id ? String(r.meetup_id) : null,
      title: String(r.title),
      body: r.body ? String(r.body) : null,
      linkTab: (r.link_tab as NotificationLinkTab) ?? 'posts',
      read: Boolean(r.read_at),
      createdAt: String(r.created_at),
    })),
    unreadCount: await unreadCount(parentId),
    nextCursor: rows.length > PAGE ? String(page[page.length - 1].created_at) : null,
  };
}

export async function markRead(parentId: string, body: { ids?: string[]; all?: boolean }): Promise<{ unreadCount: number }> {
  let q = supabaseAdmin
    .from('community_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('parent_id', parentId)
    .is('read_at', null);
  if (!body.all) {
    if (!body.ids || body.ids.length === 0) return { unreadCount: await unreadCount(parentId) };
    q = q.in('id', body.ids);
  }
  const { error } = await q;
  if (error) {
    if (isMissing(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not update notifications.');
  }
  return { unreadCount: await unreadCount(parentId) };
}

// ---------------------------------------------------------------------------------------------
// Day-before meetup reminders
// ---------------------------------------------------------------------------------------------

const TZ = 'Asia/Kolkata';
export const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: TZ });

/** Remind families going to meetups that start in 20-26 hours (once each, via dedupe key). */
export async function runMeetupReminders(now = new Date()): Promise<number> {
  const from = new Date(now.getTime() + 20 * 3_600_000).toISOString();
  const to = new Date(now.getTime() + 26 * 3_600_000).toISOString();
  const { data: meetups, error } = await supabaseAdmin
    .from('community_meetups')
    .select('id, community_id, title, starts_at, venue_name, venue_area')
    .eq('status', 'scheduled')
    .gte('starts_at', from)
    .lte('starts_at', to);
  if (error) {
    if (isMissing(error)) warnMissing(error);
    else logger.warn({ err: error }, 'notifications: reminder job could not load meetups');
    return 0;
  }
  let created = 0;
  for (const m of (meetups ?? []) as Row[]) {
    const going = await meetupRsvpParentIds(String(m.id), ['going']);
    await notify(
      going.map((parentId) => ({
        parentId,
        type: 'meetup_reminder' as const,
        circleId: String(m.community_id),
        meetupId: String(m.id),
        title: `Tomorrow: ${m.title}`,
        body: `${formatWhen(String(m.starts_at))} at ${m.venue_name}, ${m.venue_area}.`,
        linkTab: 'meetups' as const,
        dedupeKey: `reminder:${m.id}:${parentId}`,
      }))
    );
    created += going.length;
  }
  return created;
}

let jobTimer: NodeJS.Timeout | null = null;

/** Starts the reminder job (every 15 minutes, first run after 30 seconds). */
export function startCircleNotificationJobs() {
  if (jobTimer) return;
  const run = () => void runMeetupReminders().catch((err) => logger.warn({ err }, 'notifications: reminder job failed'));
  setTimeout(run, 30_000).unref();
  jobTimer = setInterval(run, 15 * 60_000);
  jobTimer.unref();
}
