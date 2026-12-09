/**
 * Pure rules for the circle feed and safety tools (no I/O, unit tested).
 *
 *   - Only active members can read a circle's feed (circle active or paused).
 *   - Writing (posts, comments) additionally needs: circle active, verified ID, accepted community
 *     guidelines, account not blocked, and staying under the hourly rate limits.
 *   - Hosts (and admins) moderate: pin / remove posts, remove comments.
 *   - Reported posts/comments are held (hidden) for admin review after REPORT_HOLD_THRESHOLD distinct
 *     members report them, or immediately on a child-safety report.
 */
import type { MembershipRole, MembershipStatus } from './membershipRules';

export const POST_MAX_CHARS = 4000;
export const COMMENT_MAX_CHARS = 2000;
export const REPORT_DETAILS_MAX_CHARS = 1000;
export const POSTS_PER_HOUR = 10;
export const COMMENTS_PER_HOUR = 60;
export const REPORT_HOLD_THRESHOLD = 3;
export const FEED_PAGE_SIZE = 20;

export const REPORT_REASONS = ['spam', 'harassment', 'inappropriate', 'child_safety', 'scam', 'privacy', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export type ReportTargetType = 'post' | 'comment' | 'member' | 'meetup';
export type ContentStatus = 'visible' | 'held' | 'removed';

export const asContentStatus = (v: unknown): ContentStatus =>
  v === 'held' || v === 'removed' ? v : 'visible';

/**
 * Plain-text cleaning for posts / comments / report details: normalises line endings, drops control
 * characters (keeps newlines and tabs), trims trailing spaces per line, collapses 3+ blank lines
 * and trims. Returns null when nothing is left. Rendering is always as text (never HTML).
 */
export function cleanText(raw: unknown, maxChars: number): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\u2060\uFEFF]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return null;
  return [...text].length > maxChars ? null : text;
}

/** First name only, for privacy in circle feeds. */
export function displayName(fullName: unknown, fallback = 'A parent'): string {
  const first = String(fullName ?? '').trim().split(/\s+/)[0] ?? '';
  return first ? first.slice(0, 40) : fallback;
}

export interface FeedAccessInput {
  circleStatus: string;
  membership: { status: MembershipStatus; role: MembershipRole } | null;
  verificationStatus: string;
  isBlocked: boolean;
  guidelinesAccepted: boolean;
}

export type WriteBlockedReason =
  | 'not_member'
  | 'circle_not_active'
  | 'verify_id'
  | 'blocked'
  | 'guidelines'
  | null;

export const WRITE_BLOCKED_MESSAGES: Record<Exclude<WriteBlockedReason, null>, string> = {
  not_member: 'Only members of this circle can see and write posts.',
  circle_not_active: 'This circle is paused, so new posts and comments are switched off for now.',
  verify_id: 'Your Government ID must be verified to post in circles.',
  blocked: 'Your account is restricted. Please contact support.',
  guidelines: 'Please read and accept the community guidelines before posting.',
};

export function canReadFeed(input: Pick<FeedAccessInput, 'circleStatus' | 'membership'>): boolean {
  return (
    input.membership?.status === 'active' && (input.circleStatus === 'active' || input.circleStatus === 'paused')
  );
}

export function writeBlockedReason(input: FeedAccessInput): WriteBlockedReason {
  if (!canReadFeed(input)) return 'not_member';
  if (input.isBlocked) return 'blocked';
  if (input.circleStatus !== 'active') return 'circle_not_active';
  if (input.verificationStatus !== 'verified') return 'verify_id';
  if (!input.guidelinesAccepted) return 'guidelines';
  return null;
}

export function isModerator(input: Pick<FeedAccessInput, 'membership'>): boolean {
  return input.membership?.status === 'active' && input.membership.role === 'host';
}

/** Hold a reported post/comment for admin review? */
export function shouldHold(params: { distinctOpenReporters: number; childSafetyReported: boolean }): boolean {
  return params.childSafetyReported || params.distinctOpenReporters >= REPORT_HOLD_THRESHOLD;
}

/** Who sees a post/comment in the feed. Removed / deleted content is never shown; held content only to its author. */
export function isVisibleTo(params: { status: ContentStatus; deleted: boolean; authorId: string; viewerId: string }): boolean {
  if (params.deleted || params.status === 'removed') return false;
  if (params.status === 'held') return params.authorId === params.viewerId;
  return true;
}

export type AdminReportAction = 'dismiss' | 'remove_content' | 'restore_content' | 'remove_member';

/** Which admin actions apply to a report target, and the resulting report status. */
export function adminActionAllowed(
  action: AdminReportAction,
  targetType: ReportTargetType
): { ok: true; reportStatus: 'actioned' | 'dismissed' } | { ok: false; message: string } {
  if (action === 'dismiss') return { ok: true, reportStatus: 'dismissed' };
  if (action === 'remove_member') return { ok: true, reportStatus: 'actioned' };
  if (targetType === 'member') return { ok: false, message: 'Members can be removed from the circle, or the report dismissed.' };
  return { ok: true, reportStatus: action === 'restore_content' ? 'dismissed' : 'actioned' };
}
