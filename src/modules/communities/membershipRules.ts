/**
 * Pure rules for joining / leaving a neighbourhood circle (no I/O, unit tested).
 *
 *   - ID verification is required: only parents whose Government ID an admin approved can join.
 *   - Only 'active' circles whose radius covers the parent's PIN code can be joined.
 *   - 'open_nearby' circles: joining is immediate. 'request' circles: an admin approves.
 *   - A member an admin removed cannot rejoin on their own.
 */
export const MEMBERSHIP_STATUSES = ['pending', 'active', 'left', 'rejected', 'removed'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
export type MembershipRole = 'member' | 'host';
export type JoinPolicy = 'open_nearby' | 'request';

/** Why a parent cannot join right now (null = can join / already a member). */
export type JoinBlockedReason = 'verify_id' | 'id_pending' | 'id_rejected' | 'removed' | 'blocked' | null;

export const asMembershipStatus = (v: unknown): MembershipStatus | null =>
  (MEMBERSHIP_STATUSES as readonly string[]).includes(String(v)) ? (String(v) as MembershipStatus) : null;

export function joinBlockedReason(params: {
  verificationStatus: string;
  isBlocked?: boolean;
  membership: MembershipStatus | null;
}): JoinBlockedReason {
  if (params.isBlocked) return 'blocked';
  if (params.membership === 'removed') return 'removed';
  if (params.membership === 'active' || params.membership === 'pending') return null;
  switch (params.verificationStatus) {
    case 'verified':
      return null;
    case 'pending':
      return 'id_pending';
    case 'rejected':
      return 'id_rejected';
    default:
      return 'verify_id';
  }
}

export const JOIN_BLOCKED_MESSAGES: Record<Exclude<JoinBlockedReason, null>, string> = {
  verify_id: 'Please verify your Government ID before joining a circle. Upload it from your account page.',
  id_pending: 'Your Government ID is being reviewed. You can join circles once our team approves it.',
  id_rejected: 'Your Government ID could not be approved. Please upload a clearer ID from your account page.',
  removed: 'You were removed from this circle by the GharShalaHub team. Please contact support if this is a mistake.',
  blocked: 'Your account is restricted. Please contact support.',
};

export type JoinDecision =
  | { ok: true; next: 'active' | 'pending'; unchanged: boolean }
  | { ok: false; httpStatus: 403 | 409; message: string };

export function decideJoin(params: {
  verificationStatus: string;
  isBlocked?: boolean;
  circleStatus: string;
  /** The circle's radius covers the parent's PIN code. */
  withinArea: boolean;
  joinPolicy: JoinPolicy;
  membership: MembershipStatus | null;
}): JoinDecision {
  // Already in (or already asked): joining again is a no-op.
  if (params.membership === 'active') return { ok: true, next: 'active', unchanged: true };
  if (params.membership === 'pending') return { ok: true, next: 'pending', unchanged: true };

  const blocked = joinBlockedReason(params);
  if (blocked) return { ok: false, httpStatus: 403, message: JOIN_BLOCKED_MESSAGES[blocked] };
  if (params.circleStatus !== 'active') {
    return { ok: false, httpStatus: 409, message: 'This circle is not open for new members right now.' };
  }
  if (!params.withinArea) {
    return {
      ok: false,
      httpStatus: 403,
      message: "Your profile PIN code is outside this circle's area. Update your address if you have moved.",
    };
  }
  return { ok: true, next: params.joinPolicy === 'request' ? 'pending' : 'active', unchanged: false };
}

export type MemberAction = 'approve' | 'reject' | 'remove' | 'restore' | 'make_host' | 'make_member';

/** Admin actions on a membership: which current statuses allow which action, and the result. */
export function decideMemberAction(
  action: MemberAction,
  current: { status: MembershipStatus; role: MembershipRole }
): { ok: true; status: MembershipStatus; role: MembershipRole } | { ok: false; message: string } {
  switch (action) {
    case 'approve':
      return current.status === 'pending'
        ? { ok: true, status: 'active', role: current.role }
        : { ok: false, message: 'Only pending requests can be approved.' };
    case 'reject':
      return current.status === 'pending'
        ? { ok: true, status: 'rejected', role: 'member' }
        : { ok: false, message: 'Only pending requests can be declined.' };
    case 'remove':
      return current.status === 'active' || current.status === 'pending'
        ? { ok: true, status: 'removed', role: 'member' }
        : { ok: false, message: 'Only current members can be removed.' };
    case 'restore':
      return current.status === 'removed'
        ? { ok: true, status: 'active', role: 'member' }
        : { ok: false, message: 'Only removed members can be restored.' };
    case 'make_host':
      return current.status === 'active'
        ? { ok: true, status: 'active', role: 'host' }
        : { ok: false, message: 'Only active members can become hosts.' };
    case 'make_member':
      return current.status === 'active'
        ? { ok: true, status: 'active', role: 'member' }
        : { ok: false, message: 'Only active members can be changed.' };
  }
}
