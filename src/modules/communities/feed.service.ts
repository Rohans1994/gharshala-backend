/**
 * Circle feed (in-app only) and safety tools: posts, comments, photos, host moderation, member
 * reports, community guidelines, and the admin report queue.
 *
 * Tables: community_posts, community_comments, community_reports
 * (migration 20261210000033). Photos live in the private `community-post-photos` bucket and are
 * served as short-lived signed URLs. Rules live in ./feedRules.ts (unit tested).
 */
import crypto from 'node:crypto';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { matchesAllowedMagicBytes } from '../tutors/tutor-documents.service';
import {
  COMMENT_MAX_CHARS,
  COMMENTS_PER_HOUR,
  FEED_PAGE_SIZE,
  POST_MAX_CHARS,
  POSTS_PER_HOUR,
  REPORT_DETAILS_MAX_CHARS,
  WRITE_BLOCKED_MESSAGES,
  adminActionAllowed,
  asContentStatus,
  canReadFeed,
  cleanText,
  displayName,
  isModerator,
  isVisibleTo,
  shouldHold,
  writeBlockedReason,
  type AdminReportAction,
  type ContentStatus,
  type FeedAccessInput,
  type ReportReason,
  type ReportTargetType,
  type WriteBlockedReason,
} from './feedRules';
import { logHostAction } from './hostActivity.service';
import { asMembershipStatus, type MembershipRole, type MembershipStatus } from './membershipRules';
import { formatWhen, meetupRsvpParentIds, notify, notifyNewPost, type NewNotification } from './notifications.service';

type Row = Record<string, unknown>;

export const POST_PHOTOS_BUCKET = 'community-post-photos';
export const POST_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const POST_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const EXT_MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const SIGNED_URL_SECONDS = 60 * 60;

// ---------------------------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------------------------

export interface FeedAuthorDto {
  id: string;
  /** First name only. */
  name: string;
  role: MembershipRole | null;
  isMe: boolean;
}

export interface FeedCommentDto {
  id: string;
  body: string;
  status: Exclude<ContentStatus, 'removed'>;
  createdAt: string;
  editedAt: string | null;
  author: FeedAuthorDto;
  reportedByMe: boolean;
}

export interface FeedPostDto {
  id: string;
  body: string;
  photoUrl: string | null;
  pinned: boolean;
  /** 'held' = hidden for review after member reports (only its author sees it, with a note). */
  status: Exclude<ContentStatus, 'removed'>;
  createdAt: string;
  editedAt: string | null;
  author: FeedAuthorDto;
  reportedByMe: boolean;
  commentCount: number;
  comments: FeedCommentDto[];
}

export interface FeedDto {
  circle: { id: string; name: string; status: string };
  me: {
    parentId: string;
    role: MembershipRole;
    canModerate: boolean;
    /** null = can post and comment. */
    writeBlockedReason: WriteBlockedReason;
    guidelinesAccepted: boolean;
  };
  posts: FeedPostDto[];
  /** Pass as `before` to load older posts; null when there are no more. */
  nextCursor: string | null;
}

export interface PostMutationDto {
  postId: string;
  /** The post as the caller now sees it; null when it is no longer visible (deleted / removed). */
  post: FeedPostDto | null;
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const isMissing = (error: { code?: string } | null | undefined) =>
  ['42P01', 'PGRST205', '42703', 'PGRST204', 'PGRST202', '42883'].includes(String(error?.code));

function feedUnavailable(error?: unknown): never {
  logger.warn({ err: error }, 'circles: feed / meetup tables missing; apply migrations 20261210000033 and 20261211000034');
  throw ApiError.serviceUnavailable('This part of circles is being set up. Please try again a little later.');
}

export function check(error: { code?: string; message?: string } | null, message: string) {
  if (!error) return;
  if (isMissing(error)) feedUnavailable(error);
  throw ApiError.fromSupabase(error, message);
}

export const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export async function selectRows(table: string, columns: string, apply: (q: any) => any): Promise<Row[]> {
  const { data, error } = await apply(supabaseAdmin.from(table).select(columns));
  check(error, `Could not load ${table}.`);
  return (data ?? []) as Row[];
}

async function firstNameOf(parentId: string): Promise<string> {
  const { data } = await supabaseAdmin.from('users').select('full_name').eq('id', parentId).maybeSingle();
  return displayName((data as Row | null)?.full_name);
}

const preview = (text: unknown, max = 80) => {
  const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
};

/** Tell the author their post / comment was removed by a host or the GharShala team (best-effort). */
async function notifyRemoved(params: { authorId: string; circleId: string; circleName: string; postId: string; kind: 'post' | 'comment'; by: 'host' | 'team'; body: unknown }) {
  await notify([
    {
      parentId: params.authorId,
      type: 'post_removed',
      circleId: params.circleId,
      postId: params.postId,
      title: `Your ${params.kind} in ${params.circleName} was removed`,
      body: `Removed by ${params.by === 'host' ? 'the circle host' : 'the GharShalaHub team'} for not following the community guidelines: “${preview(params.body, 60)}”`,
      linkTab: 'posts',
    },
  ]);
}

export interface FeedContext {
  parentId: string;
  circle: { id: string; name: string; status: string };
  membership: { status: MembershipStatus; role: MembershipRole } | null;
  access: FeedAccessInput;
}

export async function loadContext(parentId: string, circleId: string): Promise<FeedContext> {
  const [circleRes, memberRes, userRes] = await Promise.all([
    supabaseAdmin.from('communities').select('id, name, status').eq('id', circleId).maybeSingle(),
    supabaseAdmin
      .from('community_members')
      .select('status, role')
      .eq('community_id', circleId)
      .eq('parent_id', parentId)
      .maybeSingle(),
    supabaseAdmin
      .from('users')
      .select('verification_status, is_blocked, deleted_at, community_guidelines_accepted_at')
      .eq('id', parentId)
      .maybeSingle(),
  ]);
  check(circleRes.error, 'Could not load the circle.');
  check(memberRes.error, 'Could not load your membership.');
  check(userRes.error, 'Could not load your profile.');
  const circle = circleRes.data as Row | null;
  if (!circle || circle.status === 'proposed') throw ApiError.notFound('Circle not found.');
  const user = userRes.data as Row | null;
  if (!user || user.deleted_at) throw ApiError.notFound('Your account could not be found.');

  const m = memberRes.data as Row | null;
  const status = m ? asMembershipStatus(m.status) : null;
  const membership = status ? { status, role: (m!.role === 'host' ? 'host' : 'member') as MembershipRole } : null;
  return {
    parentId,
    circle: { id: String(circle.id), name: String(circle.name), status: String(circle.status) },
    membership,
    access: {
      circleStatus: String(circle.status),
      membership,
      verificationStatus: String(user.verification_status ?? 'unverified'),
      isBlocked: Boolean(user.is_blocked),
      guidelinesAccepted: Boolean(user.community_guidelines_accepted_at),
    },
  };
}

export function requireRead(ctx: FeedContext) {
  if (!canReadFeed(ctx.access)) throw ApiError.forbidden(WRITE_BLOCKED_MESSAGES.not_member);
}

function requireWrite(ctx: FeedContext) {
  const reason = writeBlockedReason(ctx.access);
  if (reason) throw ApiError.forbidden(WRITE_BLOCKED_MESSAGES[reason]);
}

export function requireModerator(ctx: FeedContext) {
  requireRead(ctx);
  if (!isModerator(ctx.access)) throw ApiError.forbidden('Only the circle host can do this.');
}

async function signedUrls(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(paths.filter(Boolean))];
  if (unique.length === 0) return out;
  const { data, error } = await supabaseAdmin.storage.from(POST_PHOTOS_BUCKET).createSignedUrls(unique, SIGNED_URL_SECONDS);
  if (error) {
    logger.warn({ err: error }, 'circle feed: could not sign photo URLs');
    return out;
  }
  for (const item of data ?? []) if (item.path && item.signedUrl) out.set(item.path, item.signedUrl);
  return out;
}

async function countSince(table: string, authorId: string, sinceIso: string): Promise<number> {
  const { count, error } = await supabaseAdmin
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq('author_id', authorId)
    .gte('created_at', sinceIso);
  check(error, 'Could not check your recent activity.');
  return count ?? 0;
}

async function enforceRateLimit(table: 'community_posts' | 'community_comments', authorId: string) {
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const limit = table === 'community_posts' ? POSTS_PER_HOUR : COMMENTS_PER_HOUR;
  if ((await countSince(table, authorId, since)) >= limit) {
    throw ApiError.tooManyRequests(
      table === 'community_posts'
        ? `You can share up to ${POSTS_PER_HOUR} posts an hour. Please try again a little later.`
        : `You can write up to ${COMMENTS_PER_HOUR} comments an hour. Please try again a little later.`
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Building feed DTOs
// ---------------------------------------------------------------------------------------------

const POST_COLUMNS = 'id, community_id, author_id, body, photo_path, pinned, pinned_at, status, deleted_at, edited_at, created_at';
const COMMENT_COLUMNS = 'id, post_id, community_id, author_id, body, status, deleted_at, edited_at, created_at';

async function buildPosts(ctx: FeedContext, postRows: Row[]): Promise<FeedPostDto[]> {
  const visiblePosts = postRows.filter((p) =>
    isVisibleTo({
      status: asContentStatus(p.status),
      deleted: Boolean(p.deleted_at),
      authorId: String(p.author_id),
      viewerId: ctx.parentId,
    })
  );
  if (visiblePosts.length === 0) return [];
  const postIds = visiblePosts.map((p) => String(p.id));

  const commentRows = await selectRows('community_comments', COMMENT_COLUMNS, (q) =>
    q.in('post_id', postIds).is('deleted_at', null).in('status', ['visible', 'held']).order('created_at', { ascending: true })
  );
  const visibleComments = commentRows.filter((c) =>
    isVisibleTo({
      status: asContentStatus(c.status),
      deleted: Boolean(c.deleted_at),
      authorId: String(c.author_id),
      viewerId: ctx.parentId,
    })
  );

  const authorIds = [...new Set([...visiblePosts, ...visibleComments].map((r) => String(r.author_id)))];
  const targetIds = [...postIds, ...visibleComments.map((c) => String(c.id))];
  const [users, roles, myReports, urls] = await Promise.all([
    selectRows('users', 'id, full_name', (q) => q.in('id', authorIds)),
    selectRows('community_members', 'parent_id, role, status', (q) =>
      q.eq('community_id', ctx.circle.id).in('parent_id', authorIds)
    ),
    selectRows('community_reports', 'target_id', (q) => q.eq('reporter_id', ctx.parentId).in('target_id', targetIds)),
    signedUrls(visiblePosts.map((p) => String(p.photo_path ?? '')).filter(Boolean)),
  ]);
  const nameById = new Map(users.map((u) => [String(u.id), displayName(u.full_name)]));
  const roleById = new Map(
    roles.filter((r) => r.status === 'active').map((r) => [String(r.parent_id), (r.role === 'host' ? 'host' : 'member') as MembershipRole])
  );
  const reported = new Set(myReports.map((r) => String(r.target_id)));

  const author = (id: string): FeedAuthorDto => ({
    id,
    name: nameById.get(id) ?? 'A parent',
    role: roleById.get(id) ?? null,
    isMe: id === ctx.parentId,
  });

  const commentsByPost = new Map<string, FeedCommentDto[]>();
  for (const c of visibleComments) {
    const list = commentsByPost.get(String(c.post_id)) ?? [];
    list.push({
      id: String(c.id),
      body: String(c.body),
      status: asContentStatus(c.status) === 'held' ? 'held' : 'visible',
      createdAt: String(c.created_at),
      editedAt: str(c.edited_at),
      author: author(String(c.author_id)),
      reportedByMe: reported.has(String(c.id)),
    });
    commentsByPost.set(String(c.post_id), list);
  }

  return visiblePosts.map((p) => {
    const comments = commentsByPost.get(String(p.id)) ?? [];
    return {
      id: String(p.id),
      body: String(p.body),
      photoUrl: p.photo_path ? urls.get(String(p.photo_path)) ?? null : null,
      pinned: Boolean(p.pinned),
      status: asContentStatus(p.status) === 'held' ? 'held' : 'visible',
      createdAt: String(p.created_at),
      editedAt: str(p.edited_at),
      author: author(String(p.author_id)),
      reportedByMe: reported.has(String(p.id)),
      commentCount: comments.length,
      comments,
    };
  });
}

async function postMutation(ctx: FeedContext, postId: string): Promise<PostMutationDto> {
  const rows = await selectRows('community_posts', POST_COLUMNS, (q) => q.eq('id', postId));
  const [post] = await buildPosts(ctx, rows);
  return { postId, post: post ?? null };
}

async function loadPost(circleId: string, postId: string): Promise<Row> {
  const { data, error } = await supabaseAdmin
    .from('community_posts')
    .select(POST_COLUMNS + ', moderated_by')
    .eq('id', postId)
    .eq('community_id', circleId)
    .maybeSingle();
  check(error, 'Could not load the post.');
  const row = data as unknown as Row | null;
  if (!row || row.deleted_at) throw ApiError.notFound('Post not found.');
  return row;
}

async function loadComment(circleId: string, postId: string, commentId: string): Promise<Row> {
  const { data, error } = await supabaseAdmin
    .from('community_comments')
    .select(COMMENT_COLUMNS + ', moderated_by')
    .eq('id', commentId)
    .eq('post_id', postId)
    .eq('community_id', circleId)
    .maybeSingle();
  check(error, 'Could not load the comment.');
  const row = data as unknown as Row | null;
  if (!row || row.deleted_at) throw ApiError.notFound('Comment not found.');
  return row;
}

// ---------------------------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------------------------

export async function getFeed(parentId: string, circleId: string, before?: string): Promise<FeedDto> {
  const ctx = await loadContext(parentId, circleId);
  requireRead(ctx);

  const pinned = before
    ? []
    : await selectRows('community_posts', POST_COLUMNS, (q) =>
        q
          .eq('community_id', circleId)
          .eq('pinned', true)
          .is('deleted_at', null)
          .in('status', ['visible', 'held'])
          .order('pinned_at', { ascending: false })
          .limit(10)
      );
  const regular = await selectRows('community_posts', POST_COLUMNS, (q) => {
    let query = q
      .eq('community_id', circleId)
      .eq('pinned', false)
      .is('deleted_at', null)
      .in('status', ['visible', 'held'])
      .order('created_at', { ascending: false })
      .limit(FEED_PAGE_SIZE + 1);
    if (before) query = query.lt('created_at', before);
    return query;
  });
  const page = regular.slice(0, FEED_PAGE_SIZE);
  const nextCursor = regular.length > FEED_PAGE_SIZE ? String(page[page.length - 1].created_at) : null;
  const posts = await buildPosts(ctx, [...pinned, ...page]);

  return {
    circle: ctx.circle,
    me: {
      parentId,
      role: ctx.membership?.role ?? 'member',
      canModerate: isModerator(ctx.access),
      writeBlockedReason: writeBlockedReason(ctx.access),
      guidelinesAccepted: ctx.access.guidelinesAccepted,
    },
    posts,
    nextCursor,
  };
}

export async function acceptGuidelines(parentId: string): Promise<{ acceptedAt: string }> {
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('users')
    .update({ community_guidelines_accepted_at: now })
    .eq('id', parentId)
    .is('community_guidelines_accepted_at', null);
  check(error, 'Could not save your acceptance.');
  return { acceptedAt: now };
}

// ---------------------------------------------------------------------------------------------
// Photos and posts
// ---------------------------------------------------------------------------------------------

/** Upload a photo for a post the parent is about to create; returns the path to send with the post. */
export async function uploadPostPhoto(
  parentId: string,
  circleId: string,
  params: { contentType: string | undefined; body: unknown }
): Promise<{ photoPath: string; previewUrl: string | null }> {
  const ctx = await loadContext(parentId, circleId);
  requireWrite(ctx);

  const mimeType = String(params.contentType || '').split(';')[0].trim().toLowerCase();
  const ext = PHOTO_EXT[mimeType];
  if (!ext) throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Please attach a JPEG, PNG or WebP photo.');
  const buf = Buffer.isBuffer(params.body) ? params.body : Buffer.alloc(0);
  if (buf.length === 0 || buf.length > POST_PHOTO_MAX_BYTES) throw ApiError.badRequest('Photos must be under 5 MB.');
  if (!matchesAllowedMagicBytes(buf, mimeType)) throw ApiError.badRequest('This file is not a valid JPEG, PNG or WebP photo.');

  const photoPath = `${circleId}/${parentId}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const options = { contentType: mimeType, cacheControl: '3600', upsert: false };
  let upload = await supabaseAdmin.storage.from(POST_PHOTOS_BUCKET).upload(photoPath, buf, options);
  if (upload.error && String(upload.error.message || '').toLowerCase().includes('not found')) {
    await supabaseAdmin.storage.createBucket(POST_PHOTOS_BUCKET, {
      public: false,
      fileSizeLimit: POST_PHOTO_MAX_BYTES,
      allowedMimeTypes: POST_PHOTO_MIME_TYPES,
    });
    upload = await supabaseAdmin.storage.from(POST_PHOTOS_BUCKET).upload(photoPath, buf, options);
  }
  if (upload.error) throw ApiError.upstream('Could not upload the photo. Please try again.', upload.error);
  const urls = await signedUrls([photoPath]);
  return { photoPath, previewUrl: urls.get(photoPath) ?? null };
}

function validPhotoPath(circleId: string, parentId: string, photoPath: string): string | null {
  const match = photoPath.match(/^([0-9a-f-]{36})\/([0-9a-f-]{36})\/\d{10,16}-[0-9a-f]{12}\.(jpg|png|webp)$/);
  if (!match || match[1] !== circleId || match[2] !== parentId) return null;
  return EXT_MIME[match[3]];
}

export async function createPost(
  parentId: string,
  circleId: string,
  body: { body: string; photoPath?: string }
): Promise<PostMutationDto> {
  const ctx = await loadContext(parentId, circleId);
  requireWrite(ctx);
  const text = cleanText(body.body, POST_MAX_CHARS);
  if (!text) throw ApiError.badRequest(`Please write something (up to ${POST_MAX_CHARS.toLocaleString('en-IN')} characters).`);
  let photoMime: string | null = null;
  if (body.photoPath) {
    photoMime = validPhotoPath(circleId, parentId, body.photoPath);
    if (!photoMime) throw ApiError.badRequest('The attached photo is not valid. Please attach it again.');
  }
  await enforceRateLimit('community_posts', parentId);

  const { data, error } = await supabaseAdmin
    .from('community_posts')
    .insert({
      community_id: circleId,
      author_id: parentId,
      body: text,
      photo_path: body.photoPath ?? null,
      photo_mime: photoMime,
    })
    .select('id')
    .single();
  check(error, 'Could not share your post.');
  const newPostId = String((data as Row).id);
  void firstNameOf(parentId).then((authorName) =>
    notifyNewPost({ circleId, circleName: ctx.circle.name, postId: newPostId, authorId: parentId, authorName, preview: preview(text) })
  );
  return postMutation(ctx, newPostId);
}

export async function updatePost(parentId: string, circleId: string, postId: string, body: { body: string }) {
  const ctx = await loadContext(parentId, circleId);
  requireWrite(ctx);
  const post = await loadPost(circleId, postId);
  if (String(post.author_id) !== parentId) throw ApiError.forbidden('You can only edit your own posts.');
  if (post.status === 'removed') throw ApiError.conflict('This post was removed by a moderator.');
  const text = cleanText(body.body, POST_MAX_CHARS);
  if (!text) throw ApiError.badRequest(`Please write something (up to ${POST_MAX_CHARS.toLocaleString('en-IN')} characters).`);
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_posts')
    .update({ body: text, edited_at: now, updated_at: now })
    .eq('id', postId);
  check(error, 'Could not save your changes.');
  return postMutation(ctx, postId);
}

export async function deletePost(parentId: string, circleId: string, postId: string): Promise<PostMutationDto> {
  const ctx = await loadContext(parentId, circleId);
  requireRead(ctx);
  const post = await loadPost(circleId, postId);
  if (String(post.author_id) !== parentId) throw ApiError.forbidden('You can only delete your own posts.');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_posts')
    .update({ deleted_at: now, pinned: false, updated_at: now })
    .eq('id', postId);
  check(error, 'Could not delete the post.');
  if (post.photo_path) {
    const { error: rmErr } = await supabaseAdmin.storage.from(POST_PHOTOS_BUCKET).remove([String(post.photo_path)]);
    if (rmErr) logger.warn({ err: rmErr }, 'circle feed: could not delete post photo');
  }
  return { postId, post: null };
}

export async function pinPost(parentId: string, circleId: string, postId: string, pinned: boolean) {
  const ctx = await loadContext(parentId, circleId);
  requireModerator(ctx);
  const post = await loadPost(circleId, postId);
  if (post.status !== 'visible') throw ApiError.conflict('Only visible posts can be pinned.');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_posts')
    .update({ pinned, pinned_at: pinned ? now : null, updated_at: now })
    .eq('id', postId);
  check(error, 'Could not update the post.');
  void logHostAction({
    circleId,
    hostId: parentId,
    action: pinned ? 'pin_post' : 'unpin_post',
    targetType: 'post',
    targetId: postId,
    summary: preview(post.body, 120),
  });
  return postMutation(ctx, postId);
}

/** Host removes a post (or restores one a host removed). Admin decisions are made from the report queue. */
export async function moderatePost(
  parentId: string,
  circleId: string,
  postId: string,
  body: { action: 'remove' | 'restore'; reason?: string }
) {
  const ctx = await loadContext(parentId, circleId);
  requireModerator(ctx);
  const post = await loadPost(circleId, postId);
  const now = new Date().toISOString();
  if (body.action === 'remove') {
    if (post.status === 'removed') return { postId, post: null };
    const { error } = await supabaseAdmin
      .from('community_posts')
      .update({
        status: 'removed',
        pinned: false,
        moderated_by: `host:${parentId}`,
        moderated_at: now,
        moderation_reason: body.reason ?? null,
        updated_at: now,
      })
      .eq('id', postId);
    check(error, 'Could not remove the post.');
    void logHostAction({ circleId, hostId: parentId, action: 'remove_post', targetType: 'post', targetId: postId, summary: preview(post.body, 120) });
    if (String(post.author_id) !== parentId) {
      void notifyRemoved({ authorId: String(post.author_id), circleId, circleName: ctx.circle.name, postId, kind: 'post', by: 'host', body: post.body });
    }
    return { postId, post: null };
  }
  if (post.status !== 'removed' || !String(post.moderated_by ?? '').startsWith('host:')) {
    throw ApiError.conflict('Only posts removed by a host can be restored here.');
  }
  const { error } = await supabaseAdmin
    .from('community_posts')
    .update({ status: 'visible', moderated_by: `host:${parentId}`, moderated_at: now, moderation_reason: null, updated_at: now })
    .eq('id', postId);
  check(error, 'Could not restore the post.');
  void logHostAction({ circleId, hostId: parentId, action: 'restore_post', targetType: 'post', targetId: postId, summary: preview(post.body, 120) });
  return postMutation(ctx, postId);
}

// ---------------------------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------------------------

export async function createComment(parentId: string, circleId: string, postId: string, body: { body: string }) {
  const ctx = await loadContext(parentId, circleId);
  requireWrite(ctx);
  const post = await loadPost(circleId, postId);
  if (post.status !== 'visible') throw ApiError.conflict('Comments are closed on this post.');
  const text = cleanText(body.body, COMMENT_MAX_CHARS);
  if (!text) throw ApiError.badRequest(`Please write a comment (up to ${COMMENT_MAX_CHARS.toLocaleString('en-IN')} characters).`);
  await enforceRateLimit('community_comments', parentId);
  const { error } = await supabaseAdmin
    .from('community_comments')
    .insert({ post_id: postId, community_id: circleId, author_id: parentId, body: text });
  check(error, 'Could not add your comment.');
  void notifyComment({ ctx, post, commenterId: parentId, text });
  return postMutation(ctx, postId);
}

export async function updateComment(
  parentId: string,
  circleId: string,
  postId: string,
  commentId: string,
  body: { body: string }
) {
  const ctx = await loadContext(parentId, circleId);
  requireWrite(ctx);
  const comment = await loadComment(circleId, postId, commentId);
  if (String(comment.author_id) !== parentId) throw ApiError.forbidden('You can only edit your own comments.');
  if (comment.status === 'removed') throw ApiError.conflict('This comment was removed by a moderator.');
  const text = cleanText(body.body, COMMENT_MAX_CHARS);
  if (!text) throw ApiError.badRequest(`Please write a comment (up to ${COMMENT_MAX_CHARS.toLocaleString('en-IN')} characters).`);
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_comments')
    .update({ body: text, edited_at: now, updated_at: now })
    .eq('id', commentId);
  check(error, 'Could not save your changes.');
  return postMutation(ctx, postId);
}

export async function deleteComment(parentId: string, circleId: string, postId: string, commentId: string) {
  const ctx = await loadContext(parentId, circleId);
  requireRead(ctx);
  const comment = await loadComment(circleId, postId, commentId);
  if (String(comment.author_id) !== parentId) throw ApiError.forbidden('You can only delete your own comments.');
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_comments')
    .update({ deleted_at: now, updated_at: now })
    .eq('id', commentId);
  check(error, 'Could not delete the comment.');
  return postMutation(ctx, postId);
}

export async function moderateComment(
  parentId: string,
  circleId: string,
  postId: string,
  commentId: string,
  body: { action: 'remove' | 'restore'; reason?: string }
) {
  const ctx = await loadContext(parentId, circleId);
  requireModerator(ctx);
  const comment = await loadComment(circleId, postId, commentId);
  const now = new Date().toISOString();
  if (body.action === 'restore' && (comment.status !== 'removed' || !String(comment.moderated_by ?? '').startsWith('host:'))) {
    throw ApiError.conflict('Only comments removed by a host can be restored here.');
  }
  const { error } = await supabaseAdmin
    .from('community_comments')
    .update({
      status: body.action === 'remove' ? 'removed' : 'visible',
      moderated_by: `host:${parentId}`,
      moderated_at: now,
      moderation_reason: body.action === 'remove' ? body.reason ?? null : null,
      updated_at: now,
    })
    .eq('id', commentId);
  check(error, 'Could not update the comment.');
  void logHostAction({
    circleId,
    hostId: parentId,
    action: body.action === 'remove' ? 'remove_comment' : 'restore_comment',
    targetType: 'comment',
    targetId: commentId,
    summary: preview(comment.body, 120),
  });
  if (body.action === 'remove' && String(comment.author_id) !== parentId) {
    void notifyRemoved({ authorId: String(comment.author_id), circleId, circleName: ctx.circle.name, postId, kind: 'comment', by: 'host', body: comment.body });
  }
  return postMutation(ctx, postId);
}

/** New comment: tell the post author, and others who commented on the same post (best-effort). */
async function notifyComment(params: { ctx: FeedContext; post: Row; commenterId: string; text: string }) {
  const { ctx, post, commenterId } = params;
  const postId = String(post.id);
  const authorId = String(post.author_id);
  const [name, others] = await Promise.all([
    firstNameOf(commenterId),
    selectRows('community_comments', 'author_id', (q) => q.eq('post_id', postId).is('deleted_at', null).eq('status', 'visible')).catch(
      () => [] as Row[]
    ),
  ]);
  const thread = [...new Set(others.map((r) => String(r.author_id)))].filter((id) => id !== commenterId && id !== authorId);
  const items: NewNotification[] = thread.map((parentId) => ({
    parentId,
    type: 'thread_reply' as const,
    circleId: ctx.circle.id,
    postId,
    title: `${name} also commented on a post in ${ctx.circle.name}`,
    body: preview(params.text, 120),
    linkTab: 'posts' as const,
  }));
  if (authorId !== commenterId) {
    items.push({
      parentId: authorId,
      type: 'post_comment' as const,
      circleId: ctx.circle.id,
      postId,
      title: `${name} commented on your post in ${ctx.circle.name}`,
      body: preview(params.text, 120),
      linkTab: 'posts' as const,
    });
  }
  await notify(items);
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

export async function reportContent(
  parentId: string,
  circleId: string,
  body: { targetType: ReportTargetType; targetId: string; reason: ReportReason; details?: string }
): Promise<{ reported: true; alreadyReported: boolean; held: boolean }> {
  const ctx = await loadContext(parentId, circleId);
  requireRead(ctx);

  let reportedParentId: string;
  if (body.targetType === 'post') {
    reportedParentId = String((await loadPost(circleId, body.targetId)).author_id);
  } else if (body.targetType === 'comment') {
    const { data, error } = await supabaseAdmin
      .from('community_comments')
      .select('author_id, deleted_at')
      .eq('id', body.targetId)
      .eq('community_id', circleId)
      .maybeSingle();
    check(error, 'Could not load the comment.');
    if (!data || (data as Row).deleted_at) throw ApiError.notFound('Comment not found.');
    reportedParentId = String((data as Row).author_id);
  } else if (body.targetType === 'meetup') {
    const { data, error } = await supabaseAdmin
      .from('community_meetups')
      .select('organiser_id')
      .eq('id', body.targetId)
      .eq('community_id', circleId)
      .maybeSingle();
    check(error, 'Could not load the meetup.');
    if (!data) throw ApiError.notFound('Meetup not found.');
    reportedParentId = String((data as Row).organiser_id);
  } else {
    const { data, error } = await supabaseAdmin
      .from('community_members')
      .select('parent_id')
      .eq('community_id', circleId)
      .eq('parent_id', body.targetId)
      .maybeSingle();
    check(error, 'Could not load the member.');
    if (!data) throw ApiError.notFound('Member not found in this circle.');
    reportedParentId = body.targetId;
  }
  if (reportedParentId === parentId) throw ApiError.badRequest('You cannot report yourself.');

  const details = body.details ? cleanText(body.details, REPORT_DETAILS_MAX_CHARS) : null;
  const { error } = await supabaseAdmin.from('community_reports').insert({
    community_id: circleId,
    reporter_id: parentId,
    target_type: body.targetType,
    target_id: body.targetId,
    reported_parent_id: reportedParentId,
    reason: body.reason,
    details,
  });
  if (error?.code === '23505') return { reported: true, alreadyReported: true, held: false };
  check(error, 'Could not send your report.');

  let held = false;
  if (body.targetType === 'post' || body.targetType === 'comment') {
    const open = await selectRows('community_reports', 'reporter_id, reason', (q) =>
      q.eq('target_type', body.targetType).eq('target_id', body.targetId).eq('status', 'open')
    );
    if (
      shouldHold({
        distinctOpenReporters: new Set(open.map((r) => String(r.reporter_id))).size,
        childSafetyReported: open.some((r) => r.reason === 'child_safety'),
      })
    ) {
      const table = body.targetType === 'post' ? 'community_posts' : 'community_comments';
      const now = new Date().toISOString();
      const { error: holdErr } = await supabaseAdmin
        .from(table)
        .update({ status: 'held', moderated_by: 'auto:reports', moderated_at: now, updated_at: now })
        .eq('id', body.targetId)
        .eq('status', 'visible');
      check(holdErr, 'Could not hold the reported content.');
      held = true;
    }
  }
  return { reported: true, alreadyReported: false, held };
}

// ---------------------------------------------------------------------------------------------
// Admin: report queue
// ---------------------------------------------------------------------------------------------

export interface AdminReportDto {
  id: string;
  reporterId: string;
  reporterName: string;
  reporterEmail: string | null;
  reason: ReportReason;
  details: string | null;
  status: 'open' | 'actioned' | 'dismissed';
  resolution: string | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface AdminReportTargetDto {
  key: string;
  targetType: ReportTargetType;
  targetId: string;
  circle: { id: string; name: string };
  open: boolean;
  reportCount: number;
  childSafety: boolean;
  reasons: Partial<Record<ReportReason, number>>;
  latestAt: string;
  content: {
    body: string;
    photoUrl: string | null;
    status: ContentStatus;
    deleted: boolean;
    createdAt: string;
    /** For comments: the post they belong to. */
    postBody: string | null;
  } | null;
  reportedParent: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    membershipStatus: MembershipStatus | null;
  } | null;
  reports: AdminReportDto[];
}

export async function listReportsForAdmin(status: 'open' | 'resolved'): Promise<AdminReportTargetDto[]> {
  const reports = await selectRows('community_reports', '*', (q) =>
    status === 'open'
      ? q.eq('status', 'open').order('created_at', { ascending: false }).limit(500)
      : q.in('status', ['actioned', 'dismissed']).order('resolved_at', { ascending: false }).limit(200)
  );
  if (reports.length === 0) return [];

  const byTarget = new Map<string, Row[]>();
  for (const r of reports) {
    const key = `${r.target_type}:${r.target_id}`;
    byTarget.set(key, [...(byTarget.get(key) ?? []), r]);
  }
  const ids = (type: string) => [...new Set(reports.filter((r) => r.target_type === type).map((r) => String(r.target_id)))];
  const postIds = ids('post');
  const commentIds = ids('comment');
  const meetupIds = ids('meetup');
  const meetups = meetupIds.length
    ? await selectRows(
        'community_meetups',
        'id, title, description, starts_at, venue_name, venue_area, status, created_at',
        (q) => q.in('id', meetupIds)
      )
    : [];
  const meetupById = new Map(meetups.map((m) => [String(m.id), m]));
  const [posts, comments, circles] = await Promise.all([
    postIds.length ? selectRows('community_posts', 'id, body, photo_path, status, deleted_at, created_at', (q) => q.in('id', postIds)) : [],
    commentIds.length
      ? selectRows('community_comments', 'id, post_id, body, status, deleted_at, created_at', (q) => q.in('id', commentIds))
      : [],
    selectRows('communities', 'id, name', (q) => q.in('id', [...new Set(reports.map((r) => String(r.community_id)))])),
  ]);
  const parentPostIds = [...new Set(comments.map((c) => String(c.post_id)))];
  const parentPosts = parentPostIds.length ? await selectRows('community_posts', 'id, body', (q) => q.in('id', parentPostIds)) : [];
  const people = [
    ...new Set(reports.flatMap((r) => [String(r.reporter_id), str(r.reported_parent_id)]).filter(Boolean) as string[]),
  ];
  const [users, memberships, urls] = await Promise.all([
    selectRows('users', 'id, full_name, email, phone', (q) => q.in('id', people)),
    selectRows('community_members', 'community_id, parent_id, status', (q) => q.in('parent_id', people)),
    signedUrls(posts.map((p) => String(p.photo_path ?? '')).filter(Boolean)),
  ]);
  const userById = new Map(users.map((u) => [String(u.id), u]));
  const postById = new Map(posts.map((p) => [String(p.id), p]));
  const commentById = new Map(comments.map((c) => [String(c.id), c]));
  const parentPostById = new Map(parentPosts.map((p) => [String(p.id), p]));
  const circleById = new Map(circles.map((c) => [String(c.id), String(c.name)]));
  const membershipOf = (circleId: string, parentId: string) =>
    asMembershipStatus(memberships.find((m) => String(m.community_id) === circleId && String(m.parent_id) === parentId)?.status);

  const targets: AdminReportTargetDto[] = [...byTarget].map(([key, rows]) => {
    const first = rows[0];
    const targetType = String(first.target_type) as ReportTargetType;
    const targetId = String(first.target_id);
    const circleId = String(first.community_id);
    let content: AdminReportTargetDto['content'] = null;
    if (targetType === 'post' && postById.has(targetId)) {
      const p = postById.get(targetId)!;
      content = {
        body: String(p.body),
        photoUrl: p.photo_path ? urls.get(String(p.photo_path)) ?? null : null,
        status: asContentStatus(p.status),
        deleted: Boolean(p.deleted_at),
        createdAt: String(p.created_at),
        postBody: null,
      };
    } else if (targetType === 'meetup' && meetupById.has(targetId)) {
      const m = meetupById.get(targetId)!;
      const when = new Date(String(m.starts_at)).toLocaleString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'Asia/Kolkata',
      });
      content = {
        body: `${m.title}\n${when} · ${m.venue_name}, ${m.venue_area}${m.description ? `\n\n${m.description}` : ''}`,
        photoUrl: null,
        status: m.status === 'cancelled' ? 'removed' : 'visible',
        deleted: false,
        createdAt: String(m.created_at),
        postBody: null,
      };
    } else if (targetType === 'comment' && commentById.has(targetId)) {
      const c = commentById.get(targetId)!;
      content = {
        body: String(c.body),
        photoUrl: null,
        status: asContentStatus(c.status),
        deleted: Boolean(c.deleted_at),
        createdAt: String(c.created_at),
        postBody: str(parentPostById.get(String(c.post_id))?.body),
      };
    }
    const reportedId = str(first.reported_parent_id);
    const reportedUser = reportedId ? userById.get(reportedId) : undefined;
    const reasons: Partial<Record<ReportReason, number>> = {};
    for (const r of rows) reasons[r.reason as ReportReason] = (reasons[r.reason as ReportReason] ?? 0) + 1;
    return {
      key,
      targetType,
      targetId,
      circle: { id: circleId, name: circleById.get(circleId) ?? 'Circle' },
      open: rows.some((r) => r.status === 'open'),
      reportCount: rows.length,
      childSafety: rows.some((r) => r.reason === 'child_safety'),
      reasons,
      latestAt: rows.map((r) => String(r.created_at)).sort().at(-1) ?? '',
      content,
      reportedParent: reportedId
        ? {
            id: reportedId,
            name: String(reportedUser?.full_name || reportedUser?.email || 'Parent'),
            email: str(reportedUser?.email),
            phone: str(reportedUser?.phone),
            membershipStatus: membershipOf(circleId, reportedId),
          }
        : null,
      reports: rows.map((r) => {
        const reporter = userById.get(String(r.reporter_id));
        return {
          id: String(r.id),
          reporterId: String(r.reporter_id),
          reporterName: String(reporter?.full_name || reporter?.email || 'Parent'),
          reporterEmail: str(reporter?.email),
          reason: r.reason as ReportReason,
          details: str(r.details),
          status: (r.status === 'actioned' || r.status === 'dismissed' ? r.status : 'open') as AdminReportDto['status'],
          resolution: str(r.resolution),
          resolutionNote: str(r.resolution_note),
          resolvedBy: str(r.resolved_by),
          resolvedAt: str(r.resolved_at),
          createdAt: String(r.created_at),
        };
      }),
    };
  });
  // Child-safety first, then most reported, then newest.
  return targets.sort(
    (a, b) => Number(b.childSafety) - Number(a.childSafety) || b.reportCount - a.reportCount || b.latestAt.localeCompare(a.latestAt)
  );
}

export async function actOnReports(params: {
  targetType: ReportTargetType;
  targetId: string;
  action: AdminReportAction;
  note?: string;
  adminLabel: string;
}): Promise<AdminReportTargetDto[]> {
  const allowed = adminActionAllowed(params.action, params.targetType);
  if (!allowed.ok) throw ApiError.badRequest(allowed.message);

  const open = await selectRows('community_reports', 'id, community_id, reported_parent_id', (q) =>
    q.eq('target_type', params.targetType).eq('target_id', params.targetId).eq('status', 'open')
  );
  if (open.length === 0) throw ApiError.conflict('There are no open reports for this item.');
  const circleId = String(open[0].community_id);
  const reportedParentId = str(open[0].reported_parent_id);
  const now = new Date().toISOString();
  const table = params.targetType === 'post' ? 'community_posts' : params.targetType === 'comment' ? 'community_comments' : null;

  const setContent = async (status: ContentStatus, onlyFrom?: ContentStatus[]) => {
    if (params.targetType === 'meetup') {
      // Meetups are never auto-held: "remove" cancels the meetup, "restore" reinstates it.
      if (status === 'visible' && onlyFrom) return;
      const { error } = await supabaseAdmin
        .from('community_meetups')
        .update(
          status === 'visible'
            ? { status: 'scheduled', cancelled_reason: null, cancelled_by: null, cancelled_at: null, updated_at: now }
            : {
                status: 'cancelled',
                cancelled_reason: params.note ?? 'Cancelled by the GharShalaHub team',
                cancelled_by: params.adminLabel,
                cancelled_at: now,
                updated_at: now,
              }
        )
        .eq('id', params.targetId);
      check(error, 'Could not update the meetup.');
      return;
    }
    if (!table) return;
    let q = supabaseAdmin
      .from(table)
      .update({
        status,
        ...(table === 'community_posts' && status !== 'visible' ? { pinned: false } : {}),
        moderated_by: params.adminLabel,
        moderated_at: now,
        moderation_reason: status === 'removed' ? params.note ?? null : null,
        updated_at: now,
      })
      .eq('id', params.targetId);
    if (onlyFrom) q = q.in('status', onlyFrom);
    const { error } = await q;
    check(error, 'Could not update the reported content.');
  };

  if (params.action === 'remove_content') {
    await setContent('removed');
    if (params.targetType === 'meetup') void notifyMeetupCancelledByTeam(params.targetId, circleId, params.note);
    else void notifyRemovedByTeam(params.targetType, params.targetId, circleId);
  }
  if (params.action === 'restore_content') await setContent('visible');
  // Dismissing a report releases content that was held only because of the reports.
  if (params.action === 'dismiss') await setContent('visible', ['held']);
  if (params.action === 'remove_member') {
    await setContent('removed');
    if (reportedParentId) {
      const { error } = await supabaseAdmin
        .from('community_members')
        .update({
          status: 'removed',
          role: 'member',
          decided_at: now,
          decided_by: params.adminLabel,
          decision_note: params.note ?? 'Removed after member reports',
          updated_at: now,
        })
        .eq('community_id', circleId)
        .eq('parent_id', reportedParentId)
        .in('status', ['active', 'pending']);
      check(error, 'Could not remove the member from the circle.');
    }
  }

  const { error } = await supabaseAdmin
    .from('community_reports')
    .update({
      status: allowed.reportStatus,
      resolution: params.action,
      resolution_note: params.note ?? null,
      resolved_by: params.adminLabel,
      resolved_at: now,
    })
    .in('id', open.map((r) => String(r.id)));
  check(error, 'Could not close the reports.');
  return listReportsForAdmin('open');
}

/** After the GharShala team removes reported content, tell its author (best-effort). */
export async function notifyRemovedByTeam(targetType: ReportTargetType, targetId: string, circleId: string) {
  if (targetType !== 'post' && targetType !== 'comment') return;
  const table = targetType === 'post' ? 'community_posts' : 'community_comments';
  const { data } = await supabaseAdmin
    .from(table)
    .select(targetType === 'post' ? 'id, author_id, body' : 'id, post_id, author_id, body')
    .eq('id', targetId)
    .maybeSingle();
  const row = data as unknown as Row | null;
  if (!row) return;
  const { data: circle } = await supabaseAdmin.from('communities').select('name').eq('id', circleId).maybeSingle();
  await notifyRemoved({
    authorId: String(row.author_id),
    circleId,
    circleName: String((circle as Row | null)?.name ?? 'your circle'),
    postId: String(targetType === 'post' ? row.id : row.post_id),
    kind: targetType,
    by: 'team',
    body: row.body,
  });
}

/** A reported meetup was cancelled by the GharShala team: tell families going / waiting (best-effort). */
async function notifyMeetupCancelledByTeam(meetupId: string, circleId: string, note?: string) {
  const { data } = await supabaseAdmin.from('community_meetups').select('title, starts_at').eq('id', meetupId).maybeSingle();
  const m = data as Row | null;
  if (!m) return;
  const ids = await meetupRsvpParentIds(meetupId, ['going', 'waitlist']);
  await notify(
    ids.map((parentId) => ({
      parentId,
      type: 'meetup_cancelled' as const,
      circleId,
      meetupId,
      title: `Cancelled: ${m.title}`,
      body: `${formatWhen(String(m.starts_at))} was cancelled by the GharShalaHub team${note ? `: ${note}` : '.'}`,
      linkTab: 'meetups' as const,
    }))
  );
}
