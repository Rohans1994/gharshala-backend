/**
 * Host tools: a circle host (assigned by an admin) helps run their circle.
 *
 *   - sees members and pending join requests (first name, area, children's levels only)
 *   - approves or declines join requests (the parent's ID must still be verified)
 *   - edits the circle description
 *
 * Hosts cannot remove members, change radius / status / join policy, or make other hosts:
 * those stay with admins. Every host decision is recorded as `host:<parentId>` and in the host
 * activity log. All active members can see the member directory (circleDirectory).
 */
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { CIRCLE_STAGES, type CircleStage } from './circlePlanner';
import { cleanText, displayName } from './feedRules';
import { notifyJoinDecision } from './communities.service';
import { check, loadContext, requireModerator, requireRead, selectRows, str } from './feed.service';
import { logHostAction } from './hostActivity.service';
import { asMembershipStatus, decideMemberAction } from './membershipRules';

type Row = Record<string, unknown>;

export interface HostMemberDto {
  memberId: string;
  parentId: string;
  name: string;
  area: string | null;
  stages: CircleStage[];
  role: 'member' | 'host';
  isMe: boolean;
  requestedAt: string;
  joinedAt: string | null;
}

export interface HostCircleDto {
  circle: { id: string; name: string; description: string | null; joinPolicy: 'open_nearby' | 'request' };
  requests: HostMemberDto[];
  members: HostMemberDto[];
}

/** Members and pending requests of a circle, as seen inside the circle (first name, area, levels). */
async function loadMembers(circleId: string, viewerId: string): Promise<{ circle: Row; requests: HostMemberDto[]; members: HostMemberDto[] }> {
  const [{ data: circle, error }, rows] = await Promise.all([
    supabaseAdmin.from('communities').select('id, name, description, join_policy').eq('id', circleId).maybeSingle(),
    selectRows('community_members', 'id, parent_id, status, role, requested_at, joined_at', (q) =>
      q.eq('community_id', circleId).in('status', ['active', 'pending'])
    ),
  ]);
  check(error, 'Could not load the circle.');
  if (!circle) throw ApiError.notFound('Circle not found.');

  const ids = rows.map((r) => String(r.parent_id));
  const [users, timetables] = ids.length
    ? await Promise.all([
        selectRows('users', 'id, full_name, neighbourhood', (q) => q.in('id', ids)),
        selectRows('timetable', 'parent_id, obe_stage_code', (q) => q.in('parent_id', ids)),
      ])
    : [[], []];
  const userById = new Map(users.map((u) => [String(u.id), u]));
  const stagesByParent = new Map<string, Set<CircleStage>>();
  for (const t of timetables) {
    const stage = String(t.obe_stage_code);
    if (!(CIRCLE_STAGES as readonly string[]).includes(stage) || stage === 'NOT_SURE') continue;
    const set = stagesByParent.get(String(t.parent_id)) ?? new Set<CircleStage>();
    set.add(stage as CircleStage);
    stagesByParent.set(String(t.parent_id), set);
  }

  const toDto = (r: Row): HostMemberDto => {
    const u = userById.get(String(r.parent_id));
    return {
      memberId: String(r.id),
      parentId: String(r.parent_id),
      name: displayName(u?.full_name),
      area: str(u?.neighbourhood),
      stages: [...(stagesByParent.get(String(r.parent_id)) ?? [])],
      role: r.role === 'host' ? 'host' : 'member',
      isMe: String(r.parent_id) === viewerId,
      requestedAt: String(r.requested_at ?? ''),
      joinedAt: str(r.joined_at),
    };
  };
  return {
    circle: circle as Row,
    requests: rows
      .filter((r) => r.status === 'pending')
      .map(toDto)
      .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt)),
    members: rows
      .filter((r) => r.status === 'active')
      .map(toDto)
      .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'host' ? -1 : 1)),
  };
}

export async function hostCircle(parentId: string, circleId: string): Promise<HostCircleDto> {
  const ctx = await loadContext(parentId, circleId);
  requireModerator(ctx);
  const { circle: c, requests, members } = await loadMembers(circleId, parentId);
  return {
    circle: {
      id: String(c.id),
      name: String(c.name),
      description: str(c.description),
      joinPolicy: c.join_policy === 'request' ? 'request' : 'open_nearby',
    },
    requests,
    members,
  };
}

/** Member directory for any active member of the circle (no pending requests). */
export async function circleDirectory(parentId: string, circleId: string): Promise<{ members: HostMemberDto[] }> {
  const ctx = await loadContext(parentId, circleId);
  requireRead(ctx);
  const { members } = await loadMembers(circleId, parentId);
  return { members };
}

export async function hostDecideRequest(
  parentId: string,
  circleId: string,
  memberId: string,
  action: 'approve' | 'reject'
): Promise<HostCircleDto> {
  const ctx = await loadContext(parentId, circleId);
  requireModerator(ctx);
  const { data: row, error } = await supabaseAdmin
    .from('community_members')
    .select('id, parent_id, status, role')
    .eq('id', memberId)
    .eq('community_id', circleId)
    .maybeSingle();
  check(error, 'Could not load the request.');
  if (!row) throw ApiError.notFound('Request not found.');
  const current = { status: asMembershipStatus((row as Row).status) ?? 'left', role: (row as Row).role === 'host' ? 'host' as const : 'member' as const };
  const result = decideMemberAction(action, current);
  if (!result.ok) throw ApiError.conflict(result.message);

  if (action === 'approve') {
    const { data: user, error: userErr } = await supabaseAdmin
      .from('users')
      .select('verification_status, is_blocked')
      .eq('id', String((row as Row).parent_id))
      .maybeSingle();
    check(userErr, 'Could not load the parent.');
    if ((user as Row | null)?.verification_status !== 'verified' || (user as Row | null)?.is_blocked) {
      throw ApiError.conflict("This parent's Government ID is not verified, so they can't join yet.");
    }
  }
  const now = new Date().toISOString();
  const { error: saveErr } = await supabaseAdmin
    .from('community_members')
    .update({
      status: result.status,
      role: result.role,
      decided_at: now,
      decided_by: `host:${parentId}`,
      ...(result.status === 'active' ? { joined_at: now } : {}),
      updated_at: now,
    })
    .eq('id', memberId);
  check(saveErr, 'Could not update the request.');
  const parentOfRequest = String((row as Row).parent_id);
  void notifyJoinDecision(circleId, parentOfRequest, action === 'approve');
  const { data: who } = await supabaseAdmin.from('users').select('full_name').eq('id', parentOfRequest).maybeSingle();
  void logHostAction({
    circleId,
    hostId: parentId,
    action: action === 'approve' ? 'approve_request' : 'decline_request',
    targetType: 'member',
    targetId: memberId,
    summary: `${action === 'approve' ? 'Approved' : 'Declined'} ${displayName((who as Row | null)?.full_name)}`,
  });
  return hostCircle(parentId, circleId);
}

export async function hostUpdateDescription(parentId: string, circleId: string, description: string): Promise<HostCircleDto> {
  const ctx = await loadContext(parentId, circleId);
  requireModerator(ctx);
  const clean = description.trim() ? cleanText(description, 2000) : null;
  if (description.trim() && !clean) throw ApiError.badRequest('The description can be at most 2,000 characters.');
  const { error } = await supabaseAdmin
    .from('communities')
    .update({ description: clean, updated_at: new Date().toISOString() })
    .eq('id', circleId);
  check(error, 'Could not save the description.');
  void logHostAction({ circleId, hostId: parentId, action: 'edit_description', targetType: 'circle', targetId: circleId, summary: clean ?? '(cleared)' });
  return hostCircle(parentId, circleId);
}
