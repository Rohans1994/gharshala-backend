/**
 * Admin overview of a circle's content: browse posts (with comments) and meetups directly, not only
 * through reports, and remove / restore posts and comments or cancel / reinstate meetups.
 * Authors and RSVP'd families are notified; the moderation is recorded as `admin:<email>`.
 */
import { ApiError } from '../../utils/ApiError';
import { supabaseAdmin } from '../../lib/supabase';
import { asContentStatus, type ContentStatus } from './feedRules';
import { check, notifyRemovedByTeam, selectRows, str, POST_PHOTOS_BUCKET } from './feed.service';
import { formatWhen, meetupRsvpParentIds, notify } from './notifications.service';

type Row = Record<string, unknown>;

interface AdminPerson {
  id: string;
  name: string;
  email: string | null;
}

export interface AdminCommentDto {
  id: string;
  body: string;
  status: ContentStatus;
  deleted: boolean;
  author: AdminPerson;
  createdAt: string;
  moderatedBy: string | null;
  openReports: number;
}

export interface AdminPostDto {
  id: string;
  body: string;
  photoUrl: string | null;
  pinned: boolean;
  status: ContentStatus;
  deleted: boolean;
  author: AdminPerson;
  createdAt: string;
  editedAt: string | null;
  moderatedBy: string | null;
  moderationReason: string | null;
  openReports: number;
  comments: AdminCommentDto[];
}

export interface AdminMeetupDto {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  venueType: string;
  venueName: string;
  venueArea: string;
  venueAddress: string | null;
  maxFamilies: number;
  status: 'scheduled' | 'cancelled';
  cancelledReason: string | null;
  cancelledBy: string | null;
  organiser: AdminPerson;
  goingFamilies: number;
  goingChildren: number;
  waitlistCount: number;
  openReports: number;
  createdAt: string;
}

async function requireCircle(circleId: string) {
  const { data, error } = await supabaseAdmin.from('communities').select('id, name').eq('id', circleId).maybeSingle();
  check(error, 'Could not load the circle.');
  if (!data) throw ApiError.notFound('Circle not found.');
  return data as Row;
}

async function people(ids: string[]): Promise<Map<string, AdminPerson>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, AdminPerson>();
  if (unique.length === 0) return out;
  const rows = await selectRows('users', 'id, full_name, email', (q) => q.in('id', unique));
  for (const u of rows) out.set(String(u.id), { id: String(u.id), name: String(u.full_name || u.email || 'Parent'), email: str(u.email) });
  return out;
}

async function openReportCounts(targetType: string, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  const rows = await selectRows('community_reports', 'target_id', (q) => q.eq('target_type', targetType).eq('status', 'open').in('target_id', ids));
  for (const r of rows) out.set(String(r.target_id), (out.get(String(r.target_id)) ?? 0) + 1);
  return out;
}

const unknownPerson = (id: string): AdminPerson => ({ id, name: 'Parent', email: null });

// ---------------------------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------------------------

const POST_COLS = 'id, author_id, body, photo_path, pinned, status, deleted_at, edited_at, created_at, moderated_by, moderation_reason';
const COMMENT_COLS = 'id, post_id, author_id, body, status, deleted_at, created_at, moderated_by';

async function buildAdminPosts(rows: Row[]): Promise<AdminPostDto[]> {
  if (rows.length === 0) return [];
  const postIds = rows.map((r) => String(r.id));
  const comments = await selectRows('community_comments', COMMENT_COLS, (q) => q.in('post_id', postIds).order('created_at', { ascending: true }));
  const [who, postReports, commentReports] = await Promise.all([
    people([...rows, ...comments].map((r) => String(r.author_id))),
    openReportCounts('post', postIds),
    openReportCounts('comment', comments.map((c) => String(c.id))),
  ]);
  const paths = rows.map((r) => String(r.photo_path ?? '')).filter(Boolean);
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabaseAdmin.storage.from(POST_PHOTOS_BUCKET).createSignedUrls(paths, 3600);
    for (const item of data ?? []) if (item.path && item.signedUrl) urls.set(item.path, item.signedUrl);
  }
  return rows.map((p) => ({
    id: String(p.id),
    body: String(p.body),
    photoUrl: p.photo_path ? urls.get(String(p.photo_path)) ?? null : null,
    pinned: Boolean(p.pinned),
    status: asContentStatus(p.status),
    deleted: Boolean(p.deleted_at),
    author: who.get(String(p.author_id)) ?? unknownPerson(String(p.author_id)),
    createdAt: String(p.created_at),
    editedAt: str(p.edited_at),
    moderatedBy: str(p.moderated_by),
    moderationReason: str(p.moderation_reason),
    openReports: postReports.get(String(p.id)) ?? 0,
    comments: comments
      .filter((c) => String(c.post_id) === String(p.id))
      .map((c) => ({
        id: String(c.id),
        body: String(c.body),
        status: asContentStatus(c.status),
        deleted: Boolean(c.deleted_at),
        author: who.get(String(c.author_id)) ?? unknownPerson(String(c.author_id)),
        createdAt: String(c.created_at),
        moderatedBy: str(c.moderated_by),
        openReports: commentReports.get(String(c.id)) ?? 0,
      })),
  }));
}

export async function listCirclePosts(circleId: string, before?: string): Promise<{ posts: AdminPostDto[]; nextCursor: string | null }> {
  await requireCircle(circleId);
  const rows = await selectRows('community_posts', POST_COLS, (q) => {
    let query = q.eq('community_id', circleId).order('created_at', { ascending: false }).limit(21);
    if (before) query = query.lt('created_at', before);
    return query;
  });
  const page = rows.slice(0, 20);
  return { posts: await buildAdminPosts(page), nextCursor: rows.length > 20 ? String(page[page.length - 1].created_at) : null };
}

async function adminPost(circleId: string, postId: string): Promise<AdminPostDto> {
  const rows = await selectRows('community_posts', POST_COLS, (q) => q.eq('id', postId).eq('community_id', circleId));
  if (rows.length === 0) throw ApiError.notFound('Post not found.');
  return (await buildAdminPosts(rows))[0];
}

export async function moderatePostAsAdmin(params: {
  circleId: string;
  postId: string;
  action: 'remove' | 'restore';
  note?: string;
  adminLabel: string;
}): Promise<AdminPostDto> {
  const before = await adminPost(params.circleId, params.postId);
  if (before.deleted) throw ApiError.conflict('The author deleted this post.');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_posts')
    .update({
      status: params.action === 'remove' ? 'removed' : 'visible',
      ...(params.action === 'remove' ? { pinned: false } : {}),
      moderated_by: params.adminLabel,
      moderated_at: now,
      moderation_reason: params.action === 'remove' ? params.note ?? null : null,
      updated_at: now,
    })
    .eq('id', params.postId);
  check(error, 'Could not update the post.');
  if (params.action === 'remove' && before.status !== 'removed') void notifyRemovedByTeam('post', params.postId, params.circleId);
  return adminPost(params.circleId, params.postId);
}

export async function moderateCommentAsAdmin(params: {
  circleId: string;
  postId: string;
  commentId: string;
  action: 'remove' | 'restore';
  note?: string;
  adminLabel: string;
}): Promise<AdminPostDto> {
  const rows = await selectRows('community_comments', 'id, status, deleted_at', (q) =>
    q.eq('id', params.commentId).eq('post_id', params.postId).eq('community_id', params.circleId)
  );
  if (rows.length === 0) throw ApiError.notFound('Comment not found.');
  if (rows[0].deleted_at) throw ApiError.conflict('The author deleted this comment.');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_comments')
    .update({
      status: params.action === 'remove' ? 'removed' : 'visible',
      moderated_by: params.adminLabel,
      moderated_at: now,
      moderation_reason: params.action === 'remove' ? params.note ?? null : null,
      updated_at: now,
    })
    .eq('id', params.commentId);
  check(error, 'Could not update the comment.');
  if (params.action === 'remove' && rows[0].status !== 'removed') void notifyRemovedByTeam('comment', params.commentId, params.circleId);
  return adminPost(params.circleId, params.postId);
}

// ---------------------------------------------------------------------------------------------
// Meetups
// ---------------------------------------------------------------------------------------------

const MEETUP_COLS =
  'id, organiser_id, title, starts_at, ends_at, venue_type, venue_name, venue_area, venue_address, max_families, status, cancelled_reason, cancelled_by, created_at';

async function buildAdminMeetups(rows: Row[]): Promise<AdminMeetupDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => String(r.id));
  const [rsvps, who, reports] = await Promise.all([
    selectRows('community_meetup_rsvps', 'meetup_id, status, children_count', (q) => q.in('meetup_id', ids).in('status', ['going', 'waitlist'])),
    people(rows.map((r) => String(r.organiser_id))),
    openReportCounts('meetup', ids),
  ]);
  return rows.map((m) => {
    const mine = rsvps.filter((r) => String(r.meetup_id) === String(m.id));
    const going = mine.filter((r) => r.status === 'going');
    return {
      id: String(m.id),
      title: String(m.title),
      startsAt: String(m.starts_at),
      endsAt: String(m.ends_at),
      venueType: String(m.venue_type),
      venueName: String(m.venue_name),
      venueArea: String(m.venue_area),
      venueAddress: str(m.venue_address),
      maxFamilies: Number(m.max_families),
      status: m.status === 'cancelled' ? 'cancelled' : 'scheduled',
      cancelledReason: str(m.cancelled_reason),
      cancelledBy: str(m.cancelled_by),
      organiser: who.get(String(m.organiser_id)) ?? unknownPerson(String(m.organiser_id)),
      goingFamilies: going.length,
      goingChildren: going.reduce((n, r) => n + Number(r.children_count ?? 0), 0),
      waitlistCount: mine.length - going.length,
      openReports: reports.get(String(m.id)) ?? 0,
      createdAt: String(m.created_at),
    };
  });
}

export async function listCircleMeetups(circleId: string): Promise<{ meetups: AdminMeetupDto[] }> {
  await requireCircle(circleId);
  const rows = await selectRows('community_meetups', MEETUP_COLS, (q) => q.eq('community_id', circleId).order('starts_at', { ascending: false }).limit(100));
  return { meetups: await buildAdminMeetups(rows) };
}

export async function setMeetupStatusAsAdmin(params: {
  circleId: string;
  meetupId: string;
  action: 'cancel' | 'reinstate';
  reason?: string;
  adminLabel: string;
}): Promise<AdminMeetupDto> {
  const circle = await requireCircle(params.circleId);
  const rows = await selectRows('community_meetups', MEETUP_COLS, (q) => q.eq('id', params.meetupId).eq('community_id', params.circleId));
  if (rows.length === 0) throw ApiError.notFound('Meetup not found.');
  const m = rows[0];
  if (new Date(String(m.ends_at)).getTime() < Date.now()) throw ApiError.conflict('This meetup has already ended.');
  if (params.action === 'cancel' && m.status === 'cancelled') throw ApiError.conflict('This meetup is already cancelled.');
  if (params.action === 'reinstate' && m.status !== 'cancelled') throw ApiError.conflict('This meetup is not cancelled.');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_meetups')
    .update(
      params.action === 'cancel'
        ? { status: 'cancelled', cancelled_reason: params.reason ?? 'Cancelled by the GharShalaHub team', cancelled_by: params.adminLabel, cancelled_at: now, updated_at: now }
        : { status: 'scheduled', cancelled_reason: null, cancelled_by: null, cancelled_at: null, updated_at: now }
    )
    .eq('id', params.meetupId);
  check(error, 'Could not update the meetup.');

  void meetupRsvpParentIds(params.meetupId, ['going', 'waitlist']).then((ids) =>
    notify(
      ids.map((parentId) => ({
        parentId,
        type: params.action === 'cancel' ? ('meetup_cancelled' as const) : ('meetup_updated' as const),
        circleId: params.circleId,
        meetupId: params.meetupId,
        title: params.action === 'cancel' ? `Cancelled: ${m.title}` : `Back on: ${m.title}`,
        body:
          params.action === 'cancel'
            ? `${formatWhen(String(m.starts_at))} in ${circle.name} was cancelled by the GharShalaHub team${params.reason ? `: ${params.reason}` : '.'}`
            : `${formatWhen(String(m.starts_at))} in ${circle.name} is going ahead. Your RSVP is unchanged.`,
        linkTab: 'meetups' as const,
      }))
    )
  );
  const [dto] = await buildAdminMeetups(
    await selectRows('community_meetups', MEETUP_COLS, (q) => q.eq('id', params.meetupId))
  );
  return dto;
}
