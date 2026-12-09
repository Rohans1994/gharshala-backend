import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  canManageMeetup,
  createMeetupBlockedReason,
  rsvpBlockedReason,
  showAddress,
  validChildren,
  validateMeetup,
  type MeetupInput,
} from './meetupRules';

const now = new Date('2026-12-10T06:00:00Z');
const input: MeetupInput = {
  title: '  Saturday park meetup ',
  description: 'Bring a mat!',
  startsAt: '2026-12-12T03:30:00Z',
  durationMinutes: 120,
  venueType: 'park',
  venueName: 'Joggers Park',
  venueArea: 'Bhandup West',
  venueAddress: 'Near the main gate',
  publicPlaceConfirmed: true,
  stages: ['LEVEL_A', 'LEVEL_C', 'LEVEL_A'],
  maxFamilies: 10,
  whatToBring: 'Water and snacks',
};

const access = {
  circleStatus: 'active',
  membership: { status: 'active' as const, role: 'host' as const },
  verificationStatus: 'verified',
  isBlocked: false,
  guidelinesAccepted: true,
};

describe('validateMeetup', () => {
  test('cleans a valid meetup and computes the end time', () => {
    const r = validateMeetup(input, now);
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.value.title, 'Saturday park meetup');
      assert.equal(r.value.endsAt, '2026-12-12T05:30:00.000Z');
      assert.deepEqual(r.value.stages, ['LEVEL_A', 'LEVEL_C']);
    }
  });

  test('public places only', () => {
    assert.equal(validateMeetup({ ...input, publicPlaceConfirmed: false }, now).ok, false);
    assert.equal(validateMeetup({ ...input, venueType: 'home' }, now).ok, false);
  });

  test('timing: at least 1 hour ahead, at most 180 days, 15 min to 12 h', () => {
    assert.equal(validateMeetup({ ...input, startsAt: '2026-12-10T06:30:00Z' }, now).ok, false);
    assert.equal(validateMeetup({ ...input, startsAt: '2027-07-01T06:00:00Z' }, now).ok, false);
    assert.equal(validateMeetup({ ...input, durationMinutes: 10 }, now).ok, false);
    assert.equal(validateMeetup({ ...input, durationMinutes: 13 * 60 }, now).ok, false);
    assert.equal(validateMeetup({ ...input, startsAt: 'not a date' }, now).ok, false);
  });

  test('capacity, venue and levels are checked', () => {
    assert.equal(validateMeetup({ ...input, maxFamilies: 1 }, now).ok, false);
    assert.equal(validateMeetup({ ...input, maxFamilies: 101 }, now).ok, false);
    assert.equal(validateMeetup({ ...input, venueName: ' ' }, now).ok, false);
    assert.equal(validateMeetup({ ...input, venueArea: '' }, now).ok, false);
    assert.equal(validateMeetup({ ...input, stages: ['NOT_SURE'] }, now).ok, false);
    assert.equal(validateMeetup({ ...input, title: 'Hi' }, now).ok, false);
  });
});

describe('permissions', () => {
  test('only hosts create meetups (with verified ID, guidelines, active circle)', () => {
    assert.equal(createMeetupBlockedReason(access), null);
    assert.equal(createMeetupBlockedReason({ ...access, membership: { status: 'active', role: 'member' } }), 'not_host');
    assert.equal(createMeetupBlockedReason({ ...access, verificationStatus: 'pending' }), 'verify_id');
    assert.equal(createMeetupBlockedReason({ ...access, circleStatus: 'paused' }), 'circle_not_active');
  });

  test('organiser or a host manages a meetup', () => {
    assert.equal(canManageMeetup({ viewerId: 'a', organiserId: 'a', viewerIsHost: false }), true);
    assert.equal(canManageMeetup({ viewerId: 'b', organiserId: 'a', viewerIsHost: true }), true);
    assert.equal(canManageMeetup({ viewerId: 'b', organiserId: 'a', viewerIsHost: false }), false);
  });

  test('RSVP needs membership and a scheduled, future meetup (not the guidelines)', () => {
    const member = { ...access, membership: { status: 'active' as const, role: 'member' as const }, guidelinesAccepted: false };
    assert.equal(rsvpBlockedReason({ access: member, meetupStatus: 'scheduled', startsAt: '2026-12-12T03:30:00Z', now }), null);
    assert.equal(rsvpBlockedReason({ access: member, meetupStatus: 'cancelled', startsAt: '2026-12-12T03:30:00Z', now }), 'cancelled');
    assert.equal(rsvpBlockedReason({ access: member, meetupStatus: 'scheduled', startsAt: '2026-12-10T05:00:00Z', now }), 'started');
    assert.equal(
      rsvpBlockedReason({ access: { ...member, membership: null }, meetupStatus: 'scheduled', startsAt: '2026-12-12T03:30:00Z', now }),
      'not_member'
    );
  });

  test('exact address only for families going, the organiser and hosts', () => {
    assert.equal(showAddress({ rsvpStatus: 'going', isOrganiser: false, viewerIsHost: false }), true);
    assert.equal(showAddress({ rsvpStatus: 'waitlist', isOrganiser: false, viewerIsHost: false }), false);
    assert.equal(showAddress({ rsvpStatus: null, isOrganiser: true, viewerIsHost: false }), true);
    assert.equal(showAddress({ rsvpStatus: null, isOrganiser: false, viewerIsHost: true }), true);
  });

  test('children per RSVP: 0 to 10', () => {
    assert.equal(validChildren(0), 0);
    assert.equal(validChildren(10), 10);
    assert.equal(validChildren(11), null);
    assert.equal(validChildren(1.5), null);
  });
});
