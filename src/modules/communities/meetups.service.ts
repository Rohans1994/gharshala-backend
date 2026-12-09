/**
 * Circle meetups: hosts organise get-togethers at public places; members RSVP with the number of
 * children, joining a waitlist when a meetup is full (atomic `meetup_rsvp()` function, migration
 * 20261211000034). Rules live in ./meetupRules.ts.
 */
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { CIRCLE_STAGES, type CircleStage } from './circlePlanner';
import { WRITE_BLOCKED_MESSAGES, displayName, isModerator } from './feedRules';
import { check, loadContext, requireRead, selectRows, str, type FeedContext } from './feed.service';
import { logHostAction } from './hostActivity.service';
import { activeMemberIds, formatWhen, meetupRsvpParentIds, notify } from './notifications.service';
import {
  RSVP_BLOCKED_MESSAGES,
  canManageMeetup,
  createMeetupBlockedReason,
  rsvpBlockedReason,
  showAddress,
  validChildren,
  validateMeetup,
  type MeetupInput,
  type RsvpStatus,
  type VenueType,
} from './meetupRules';

type Row = Record<string, unknown>;

export interface MeetupAttendeeDto {
  id: string;
  name: string;
  isMe: boolean;
  childrenCount: number;
}

export interface MeetupDto {
  id: string;
  circleId: string;
  circleName: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  venueType: VenueType;
  venueName: string;
  venueArea: string;
  /** Exact address: only for families going, the organiser and hosts. */
  venueAddress: string | null;
  /** True when there is an address the viewer can't see yet (RSVP to see it). */
  addressHidden: boolean;
  stages: CircleStage[];
  maxFamilies: number;
  whatToBring: string | null;
  status: 'scheduled' | 'cancelled';
  cancelledReason: string | null;
  editedAt: string | null;
  createdAt: string;
  organiser: { id: string; name: string; isMe: boolean };
  goingFamilies: number;
  goingChildren: number;
  waitlistCount: number;
  attendees: MeetupAttendeeDto[];
  myRsvp: { status: RsvpStatus; childrenCount: number; waitlistPosition: number | null } | null;
  canManage: boolean;
  /** null = can RSVP. */
  rsvpBlockedReason: string | null;
  reportedByMe: boolean;
}

const MEETUP_COLUMNS =
  'id, community_id, organiser_id, title, description, starts_at, ends_at, venue_type, venue_name, venue_area, venue_address, stages, max_families, what_to_bring, status, cancelled_reason, edited_at, created_at';

const asStages = (v: unknown): CircleStage[] =>
  Array.isArray(v) ? (v.filter((s) => (CIRCLE_STAGES as readonly string[]).includes(String(s))) as CircleStage[]) : [];

interface ViewerInCircle {
  ctx: FeedContext;
  isHost: boolean;
}

async function buildMeetups(viewerId: string, rows: Row[], viewers: Map<string, ViewerInCircle>): Promise<MeetupDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => String(r.id));
  const [rsvps, myReports] = await Promise.all([
    selectRows('community_meetup_rsvps', 'meetup_id, parent_id, status, children_count, waitlisted_at, created_at', (q) =>
      q.in('meetup_id', ids).in('status', ['going', 'waitlist'])
    ),
    selectRows('community_reports', 'target_id', (q) => q.eq('reporter_id', viewerId).eq('target_type', 'meetup').in('target_id', ids)),
  ]);
  const peopleIds = [...new Set([...rows.map((r) => String(r.organiser_id)), ...rsvps.map((r) => String(r.parent_id))])];
  const users = await selectRows('users', 'id, full_name', (q) => q.in('id', peopleIds));
  const nameById = new Map(users.map((u) => [String(u.id), displayName(u.full_name)]));
  const reported = new Set(myReports.map((r) => String(r.target_id)));

  return rows.map((m) => {
    const id = String(m.id);
    const circleId = String(m.community_id);
    const viewer = viewers.get(circleId);
    const mine = rsvps.filter((r) => String(r.meetup_id) === id);
    const going = mine.filter((r) => r.status === 'going');
    const waitlist = mine
      .filter((r) => r.status === 'waitlist')
      .sort((a, b) => String(a.waitlisted_at ?? a.created_at).localeCompare(String(b.waitlisted_at ?? b.created_at)));
    const myRow = mine.find((r) => String(r.parent_id) === viewerId);
    const myStatus = (myRow?.status as RsvpStatus | undefined) ?? null;
    const organiserId = String(m.organiser_id);
    const isOrganiser = organiserId === viewerId;
    const isHost = viewer?.isHost ?? false;
    const addressVisible = showAddress({ rsvpStatus: myStatus, isOrganiser, viewerIsHost: isHost });
    const address = str(m.venue_address);

    return {
      id,
      circleId,
      circleName: viewer?.ctx.circle.name ?? 'Circle',
      title: String(m.title),
      description: str(m.description),
      startsAt: String(m.starts_at),
      endsAt: String(m.ends_at),
      venueType: String(m.venue_type) as VenueType,
      venueName: String(m.venue_name),
      venueArea: String(m.venue_area),
      venueAddress: addressVisible ? address : null,
      addressHidden: !addressVisible && Boolean(address),
      stages: asStages(m.stages),
      maxFamilies: Number(m.max_families),
      whatToBring: str(m.what_to_bring),
      status: m.status === 'cancelled' ? 'cancelled' : 'scheduled',
      cancelledReason: str(m.cancelled_reason),
      editedAt: str(m.edited_at),
      createdAt: String(m.created_at),
      organiser: { id: organiserId, name: nameById.get(organiserId) ?? 'A parent', isMe: isOrganiser },
      goingFamilies: going.length,
      goingChildren: going.reduce((sum, r) => sum + Number(r.children_count ?? 0), 0),
      waitlistCount: waitlist.length,
      attendees: going.map((r) => ({
        id: String(r.parent_id),
        name: nameById.get(String(r.parent_id)) ?? 'A parent',
        isMe: String(r.parent_id) === viewerId,
        childrenCount: Number(r.children_count ?? 0),
      })),
      myRsvp: myRow
        ? {
            status: myStatus as RsvpStatus,
            childrenCount: Number(myRow.children_count ?? 0),
            waitlistPosition:
              myStatus === 'waitlist' ? waitlist.findIndex((r) => String(r.parent_id) === viewerId) + 1 || null : null,
          }
        : null,
      canManage: viewer ? canManageMeetup({ viewerId, organiserId, viewerIsHost: isHost }) && viewer.ctx.membership?.status === 'active' : false,
      rsvpBlockedReason: viewer
        ? rsvpBlockedReason({ access: viewer.ctx.access, meetupStatus: String(m.status), startsAt: String(m.starts_at) })
        : 'not_member',
      reportedByMe: reported.has(id),
    };
  });
}

const viewerMap = (ctx: FeedContext) => new Map([[ctx.circle.id, { ctx, isHost: isModerator(ctx.access) }]]);

async function loadMeetup(circleId: string, meetupId: string): Promise<Row> {
  const { data, error } = await supabaseAdmin
    .from('community_meetups')
    .select(MEETUP_COLUMNS)
    .eq('id', meetupId)
    .eq('community_id', circleId)
    .maybeSingle();
  check(error, 'Could not load the meetup.');
  if (!data) throw ApiError.notFound('Meetup not found.');
  return data as unknown as Row;
}

async function meetupDto(ctx: FeedContext, meetupId: string): Promise<MeetupDto> {
  const row = await loadMeetup(ctx.circle.id, meetupId);
  const [dto] = await buildMeetups(ctx.parentId, [row], viewerMap(ctx));
  return dto;
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

export async function listMeetups(
  parentId: string,
  circleId: string,
  scope: 'upcoming' | 'past'
): Promise<{ meetups: MeetupDto[]; canCreate: boolean; createBlockedReason: string | null }> {
  const ctx = await loadContext(parentId, circleId);
  requireRead(ctx);
  const nowIso = new Date().toISOString();
  const rows = await selectRows('community_meetups', MEETUP_COLUMNS, (q) =>
    scope === 'upcoming'
      ? q.eq('community_id', circleId).gte('ends_at', nowIso).order('starts_at', { ascending: true }).limit(50)
      : q.eq('community_id', circleId).lt('ends_at', nowIso).order('starts_at', { ascending: false }).limit(20)
  );
  const reason = createMeetupBlockedReason(ctx.access);
  return { meetups: await buildMeetups(parentId, rows, viewerMap(ctx)), canCreate: reason === null, createBlockedReason: reason };
}

/** Upcoming meetups the parent is going to or waiting for, across their circles. */
export async function myUpcomingMeetups(parentId: string): Promise<MeetupDto[]> {
  const rsvps = await selectRows('community_meetup_rsvps', 'meetup_id', (q) =>
    q.eq('parent_id', parentId).in('status', ['going', 'waitlist'])
  );
  if (rsvps.length === 0) return [];
  const rows = await selectRows('community_meetups', MEETUP_COLUMNS, (q) =>
    q
      .in('id', rsvps.map((r) => String(r.meetup_id)))
      .gte('ends_at', new Date().toISOString())
      .order('starts_at', { ascending: true })
      .limit(20)
  );
  const viewers = new Map<string, ViewerInCircle>();
  for (const circleId of [...new Set(rows.map((r) => String(r.community_id)))]) {
    try {
      const ctx = await loadContext(parentId, circleId);
      if (ctx.membership?.status === 'active') viewers.set(circleId, { ctx, isHost: isModerator(ctx.access) });
    } catch {
      // circle gone / no longer visible: skip its meetups
    }
  }
  return buildMeetups(
    parentId,
    rows.filter((r) => viewers.has(String(r.community_id))),
    viewers
  );
}

// ---------------------------------------------------------------------------------------------
// Hosts: create / edit / cancel
// ---------------------------------------------------------------------------------------------

function blockedMessage(reason: string): string {
  if (reason === 'not_host') return 'Only the circle host can organise meetups.';
  return WRITE_BLOCKED_MESSAGES[reason as keyof typeof WRITE_BLOCKED_MESSAGES] ?? 'You cannot organise meetups right now.';
}

export async function createMeetup(
  parentId: string,
  circleId: string,
  body: MeetupInput & { organiserChildren?: number }
): Promise<MeetupDto> {
  const ctx = await loadContext(parentId, circleId);
  const reason = createMeetupBlockedReason(ctx.access);
  if (reason) throw ApiError.forbidden(blockedMessage(reason));
  const v = validateMeetup(body);
  if (!v.ok) throw ApiError.badRequest(v.message);

  const { data, error } = await supabaseAdmin
    .from('community_meetups')
    .insert({
      community_id: circleId,
      organiser_id: parentId,
      title: v.value.title,
      description: v.value.description,
      starts_at: v.value.startsAt,
      ends_at: v.value.endsAt,
      venue_type: v.value.venueType,
      venue_name: v.value.venueName,
      venue_area: v.value.venueArea,
      venue_address: v.value.venueAddress,
      public_place_confirmed: true,
      stages: v.value.stages,
      max_families: v.value.maxFamilies,
      what_to_bring: v.value.whatToBring,
    })
    .select('id')
    .single();
  check(error, 'Could not create the meetup.');
  const meetupId = String((data as Row).id);

  // The organiser is going (with their children) unless they said otherwise.
  const children = validChildren(body.organiserChildren ?? 1);
  if (children !== null) {
    const { error: rsvpErr } = await supabaseAdmin.rpc('meetup_rsvp', {
      p_meetup_id: meetupId,
      p_parent_id: parentId,
      p_status: 'going',
      p_children: children,
    });
    check(rsvpErr, 'Could not add you to the meetup.');
  }
  void logHostAction({ circleId, hostId: parentId, action: 'create_meetup', targetType: 'meetup', targetId: meetupId, summary: `${v.value.title} · ${formatWhen(v.value.startsAt)}` });
  void activeMemberIds(circleId, [parentId]).then((members) =>
    notify(
      members.map((id) => ({
        parentId: id,
        type: 'new_meetup' as const,
        circleId,
        meetupId,
        title: `New meetup in ${ctx.circle.name}: ${v.value.title}`,
        body: `${formatWhen(v.value.startsAt)} at ${v.value.venueName}, ${v.value.venueArea}. RSVP to save a place.`,
        linkTab: 'meetups' as const,
      }))
    )
  );
  return meetupDto(ctx, meetupId);
}

/** Families on the waitlist before a change who now have a place get told (best-effort). */
async function notifyPromoted(params: { meetupId: string; circleId: string; waitlistBefore: string[]; title: string; startsAt: string }) {
  if (params.waitlistBefore.length === 0) return;
  const goingNow = new Set(await meetupRsvpParentIds(params.meetupId, ['going']));
  await notify(
    params.waitlistBefore
      .filter((id) => goingNow.has(id))
      .map((parentId) => ({
        parentId,
        type: 'waitlist_promoted' as const,
        circleId: params.circleId,
        meetupId: params.meetupId,
        title: `A place opened up: you’re going to ${params.title}`,
        body: `${formatWhen(params.startsAt)}. If you can’t make it, please update your RSVP so the next family can go.`,
        linkTab: 'meetups' as const,
      }))
  );
}

/** Tell families going / waiting that a meetup changed or was cancelled (best-effort). */
async function notifyRsvps(params: {
  meetupId: string;
  circleId: string;
  circleName: string;
  exclude: string;
  type: 'meetup_updated' | 'meetup_cancelled';
  title: string;
  body: string;
}) {
  const ids = (await meetupRsvpParentIds(params.meetupId, ['going', 'waitlist'])).filter((id) => id !== params.exclude);
  await notify(
    ids.map((parentId) => ({
      parentId,
      type: params.type,
      circleId: params.circleId,
      meetupId: params.meetupId,
      title: params.title,
      body: params.body,
      linkTab: 'meetups' as const,
    }))
  );
}

async function requireManage(ctx: FeedContext, meetup: Row) {
  requireRead(ctx);
  if (!canManageMeetup({ viewerId: ctx.parentId, organiserId: String(meetup.organiser_id), viewerIsHost: isModerator(ctx.access) })) {
    throw ApiError.forbidden('Only the organiser or the circle host can change this meetup.');
  }
  if (meetup.status !== 'scheduled') throw ApiError.conflict('This meetup was cancelled.');
  if (new Date(String(meetup.ends_at)).getTime() < Date.now()) throw ApiError.conflict('This meetup has already ended.');
}

export async function updateMeetup(parentId: string, circleId: string, meetupId: string, body: MeetupInput): Promise<MeetupDto> {
  const ctx = await loadContext(parentId, circleId);
  const meetup = await loadMeetup(circleId, meetupId);
  await requireManage(ctx, meetup);
  const v = validateMeetup(body);
  if (!v.ok) throw ApiError.badRequest(v.message);
  const waitlistBefore = await meetupRsvpParentIds(meetupId, ['waitlist']);
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_meetups')
    .update({
      title: v.value.title,
      description: v.value.description,
      starts_at: v.value.startsAt,
      ends_at: v.value.endsAt,
      venue_type: v.value.venueType,
      venue_name: v.value.venueName,
      venue_area: v.value.venueArea,
      venue_address: v.value.venueAddress,
      stages: v.value.stages,
      max_families: v.value.maxFamilies,
      what_to_bring: v.value.whatToBring,
      edited_at: now,
      updated_at: now,
    })
    .eq('id', meetupId);
  check(error, 'Could not save the meetup.');
  if (v.value.maxFamilies > Number(meetup.max_families)) {
    const { error: fillErr } = await supabaseAdmin.rpc('meetup_fill_waitlist', { p_meetup_id: meetupId });
    check(fillErr, 'Could not update the waitlist.');
    void notifyPromoted({ meetupId, circleId, waitlistBefore, title: v.value.title, startsAt: v.value.startsAt });
  }
  const changes: string[] = [];
  if (v.value.startsAt !== new Date(String(meetup.starts_at)).toISOString() || v.value.endsAt !== new Date(String(meetup.ends_at)).toISOString()) {
    changes.push(`new time ${formatWhen(v.value.startsAt)}`);
  }
  if (v.value.venueName !== meetup.venue_name || v.value.venueArea !== meetup.venue_area || v.value.venueAddress !== (meetup.venue_address ?? null)) {
    changes.push(`venue ${v.value.venueName}, ${v.value.venueArea}`);
  }
  void logHostAction({ circleId, hostId: parentId, action: 'edit_meetup', targetType: 'meetup', targetId: meetupId, summary: `${v.value.title}${changes.length ? ` (${changes.join('; ')})` : ''}` });
  void notifyRsvps({
    meetupId,
    circleId,
    circleName: ctx.circle.name,
    exclude: parentId,
    type: 'meetup_updated',
    title: `Meetup updated: ${v.value.title}`,
    body: changes.length ? `Changed: ${changes.join('; ')}.` : 'The organiser updated the details. Take a look.',
  });
  return meetupDto(ctx, meetupId);
}

export async function cancelMeetup(parentId: string, circleId: string, meetupId: string, reason?: string): Promise<MeetupDto> {
  const ctx = await loadContext(parentId, circleId);
  const meetup = await loadMeetup(circleId, meetupId);
  await requireManage(ctx, meetup);
  const now = new Date().toISOString();
  const { error } = await supabaseAdmin
    .from('community_meetups')
    .update({
      status: 'cancelled',
      cancelled_reason: reason?.trim() ? reason.trim().slice(0, 300) : null,
      cancelled_by: `host:${parentId}`,
      cancelled_at: now,
      updated_at: now,
    })
    .eq('id', meetupId);
  check(error, 'Could not cancel the meetup.');
  void logHostAction({ circleId, hostId: parentId, action: 'cancel_meetup', targetType: 'meetup', targetId: meetupId, summary: `${meetup.title}${reason?.trim() ? `: ${reason.trim()}` : ''}` });
  void notifyRsvps({
    meetupId,
    circleId,
    circleName: ctx.circle.name,
    exclude: parentId,
    type: 'meetup_cancelled',
    title: `Cancelled: ${meetup.title}`,
    body: `${formatWhen(String(meetup.starts_at))} is cancelled${reason?.trim() ? `: ${reason.trim()}` : '.'}`,
  });
  return meetupDto(ctx, meetupId);
}

// ---------------------------------------------------------------------------------------------
// RSVP
// ---------------------------------------------------------------------------------------------

export async function rsvpMeetup(
  parentId: string,
  circleId: string,
  meetupId: string,
  body: { status: 'going' | 'not_going'; childrenCount: number }
): Promise<MeetupDto> {
  const ctx = await loadContext(parentId, circleId);
  const meetup = await loadMeetup(circleId, meetupId);
  const reason = rsvpBlockedReason({ access: ctx.access, meetupStatus: String(meetup.status), startsAt: String(meetup.starts_at) });
  if (reason) throw ApiError.forbidden(RSVP_BLOCKED_MESSAGES[reason] ?? 'You cannot RSVP right now.');
  const children = validChildren(body.childrenCount);
  if (children === null) throw ApiError.badRequest('Number of children must be between 0 and 10.');
  const waitlistBefore = body.status === 'not_going' ? await meetupRsvpParentIds(meetupId, ['waitlist']) : [];
  const { error } = await supabaseAdmin.rpc('meetup_rsvp', {
    p_meetup_id: meetupId,
    p_parent_id: parentId,
    p_status: body.status,
    p_children: children,
  });
  check(error, 'Could not save your RSVP.');
  if (waitlistBefore.length) {
    void notifyPromoted({ meetupId, circleId, waitlistBefore, title: String(meetup.title), startsAt: String(meetup.starts_at) });
  }
  return meetupDto(ctx, meetupId);
}
