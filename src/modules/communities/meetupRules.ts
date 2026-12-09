/**
 * Pure rules for circle meetups (no I/O, unit tested).
 *
 *   - Only circle hosts create meetups (and edit / cancel them, with the organiser).
 *   - Meetups are at public places only: a public venue type plus an explicit confirmation.
 *   - Meetups start at least 1 hour from now and at most 180 days ahead; 15 minutes to 12 hours long.
 *   - Families RSVP "going" (or join the waitlist when full) with the number of children (0-10).
 *   - The exact address is shown only to families going, the organiser and hosts.
 */
import { CIRCLE_STAGES, type CircleStage } from './circlePlanner';
import { cleanText, writeBlockedReason, type FeedAccessInput } from './feedRules';

export const VENUE_TYPES = ['park', 'library', 'museum', 'community_hall', 'sports_ground', 'cafe', 'other_public'] as const;
export type VenueType = (typeof VENUE_TYPES)[number];
export type RsvpStatus = 'going' | 'waitlist' | 'not_going';

export const MEETUP_MIN_LEAD_MINUTES = 60;
export const MEETUP_MAX_DAYS_AHEAD = 180;
export const MEETUP_MIN_MINUTES = 15;
export const MEETUP_MAX_MINUTES = 12 * 60;
export const MEETUP_MAX_CHILDREN = 10;

export interface MeetupInput {
  title: string;
  description?: string | null;
  startsAt: string;
  durationMinutes: number;
  venueType: string;
  venueName: string;
  venueArea: string;
  venueAddress?: string | null;
  publicPlaceConfirmed: boolean;
  stages?: string[];
  maxFamilies: number;
  whatToBring?: string | null;
}

export interface CleanMeetup {
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  venueType: VenueType;
  venueName: string;
  venueArea: string;
  venueAddress: string | null;
  stages: CircleStage[];
  maxFamilies: number;
  whatToBring: string | null;
}

/** Validates and cleans meetup details. `now` is injectable for tests. */
export function validateMeetup(input: MeetupInput, now = new Date()): { ok: true; value: CleanMeetup } | { ok: false; message: string } {
  const title = cleanText(input.title, 120);
  if (!title || [...title].length < 3) return { ok: false, message: 'Please give the meetup a title (3 to 120 characters).' };
  const description = input.description ? cleanText(input.description, 2000) : null;
  if (input.description && input.description.trim() && !description) {
    return { ok: false, message: 'The description can be at most 2,000 characters.' };
  }

  const start = new Date(input.startsAt);
  if (Number.isNaN(start.getTime())) return { ok: false, message: 'Please choose a valid date and time.' };
  if (start.getTime() < now.getTime() + MEETUP_MIN_LEAD_MINUTES * 60_000) {
    return { ok: false, message: 'Meetups must start at least 1 hour from now.' };
  }
  if (start.getTime() > now.getTime() + MEETUP_MAX_DAYS_AHEAD * 86_400_000) {
    return { ok: false, message: 'Meetups can be planned up to 6 months ahead.' };
  }
  const minutes = Math.round(Number(input.durationMinutes));
  if (!Number.isFinite(minutes) || minutes < MEETUP_MIN_MINUTES || minutes > MEETUP_MAX_MINUTES) {
    return { ok: false, message: 'Meetups can last between 15 minutes and 12 hours.' };
  }

  if (!(VENUE_TYPES as readonly string[]).includes(input.venueType)) {
    return { ok: false, message: 'Please choose the kind of public place.' };
  }
  if (input.publicPlaceConfirmed !== true) {
    return { ok: false, message: 'Meetups can only be held at public places. Please confirm the venue is public.' };
  }
  const venueName = cleanText(input.venueName, 120);
  if (!venueName || [...venueName].length < 2) return { ok: false, message: 'Please enter the venue name.' };
  const venueArea = cleanText(input.venueArea, 120);
  if (!venueArea || [...venueArea].length < 2) return { ok: false, message: 'Please enter the area or locality.' };
  const venueAddress = input.venueAddress ? cleanText(input.venueAddress, 300) : null;
  if (input.venueAddress && input.venueAddress.trim() && !venueAddress) {
    return { ok: false, message: 'The address can be at most 300 characters.' };
  }

  const stages = [...new Set(input.stages ?? [])];
  if (stages.some((s) => !(CIRCLE_STAGES as readonly string[]).includes(s) || s === 'NOT_SURE')) {
    return { ok: false, message: 'Invalid level selected.' };
  }
  const maxFamilies = Math.round(Number(input.maxFamilies));
  if (!Number.isFinite(maxFamilies) || maxFamilies < 2 || maxFamilies > 100) {
    return { ok: false, message: 'Maximum families must be between 2 and 100.' };
  }
  const whatToBring = input.whatToBring ? cleanText(input.whatToBring, 500) : null;
  if (input.whatToBring && input.whatToBring.trim() && !whatToBring) {
    return { ok: false, message: '“What to bring” can be at most 500 characters.' };
  }

  return {
    ok: true,
    value: {
      title,
      description,
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + minutes * 60_000).toISOString(),
      venueType: input.venueType as VenueType,
      venueName,
      venueArea,
      venueAddress,
      stages: stages as CircleStage[],
      maxFamilies,
      whatToBring,
    },
  };
}

/** Hosts create meetups; they also need what posting needs (verified ID, guidelines, active circle). */
export function createMeetupBlockedReason(access: FeedAccessInput): string | null {
  const reason = writeBlockedReason(access);
  if (reason) return reason;
  if (access.membership?.role !== 'host') return 'not_host';
  return null;
}

/** Organiser or any host of the circle can edit / cancel a meetup. */
export function canManageMeetup(params: { viewerId: string; organiserId: string; viewerIsHost: boolean }): boolean {
  return params.viewerIsHost || params.viewerId === params.organiserId;
}

/** Can the viewer RSVP right now? */
export function rsvpBlockedReason(params: {
  access: FeedAccessInput;
  meetupStatus: string;
  startsAt: string;
  now?: Date;
}): string | null {
  const reason = writeBlockedReason({ ...params.access, guidelinesAccepted: true }); // RSVP doesn't need guidelines
  if (reason) return reason;
  if (params.meetupStatus !== 'scheduled') return 'cancelled';
  if (new Date(params.startsAt).getTime() <= (params.now ?? new Date()).getTime()) return 'started';
  return null;
}

export const RSVP_BLOCKED_MESSAGES: Record<string, string> = {
  not_member: 'Only members of this circle can RSVP.',
  circle_not_active: 'This circle is paused, so RSVPs are closed for now.',
  verify_id: 'Your Government ID must be verified to RSVP.',
  blocked: 'Your account is restricted. Please contact support.',
  cancelled: 'This meetup was cancelled.',
  started: 'This meetup has already started.',
};

export function showAddress(params: { rsvpStatus: RsvpStatus | null; isOrganiser: boolean; viewerIsHost: boolean }): boolean {
  return params.isOrganiser || params.viewerIsHost || params.rsvpStatus === 'going';
}

export function validChildren(n: unknown): number | null {
  const v = Number(n);
  return Number.isInteger(v) && v >= 0 && v <= MEETUP_MAX_CHILDREN ? v : null;
}
