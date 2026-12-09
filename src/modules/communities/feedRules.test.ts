import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  adminActionAllowed,
  canReadFeed,
  cleanText,
  displayName,
  isModerator,
  isVisibleTo,
  shouldHold,
  writeBlockedReason,
} from './feedRules';

const member = { status: 'active' as const, role: 'member' as const };
const ok = {
  circleStatus: 'active',
  membership: member,
  verificationStatus: 'verified',
  isBlocked: false,
  guidelinesAccepted: true,
};

describe('cleanText', () => {
  test('trims, normalises newlines, drops control characters and collapses blank lines', () => {
    assert.equal(cleanText('  Hello\r\nworld\u0007  \n\n\n\nBye  ', 100), 'Hello\nworld\n\nBye');
  });
  test('empty or too long text is rejected', () => {
    assert.equal(cleanText('   \n ', 100), null);
    assert.equal(cleanText('\u200B', 100), null);
    assert.equal(cleanText('a'.repeat(11), 10), null);
    assert.equal(cleanText(42, 10), null);
  });
  test('counts characters, not UTF-16 units (Hindi / emoji)', () => {
    assert.equal(cleanText('नमस्ते', 6), 'नमस्ते');
    assert.equal(cleanText('😀😀', 2), '😀😀');
  });
});

describe('displayName', () => {
  test('first name only', () => {
    assert.equal(displayName('Rohan Sonawane'), 'Rohan');
    assert.equal(displayName('  '), 'A parent');
    assert.equal(displayName(null), 'A parent');
  });
});

describe('feed access', () => {
  test('only active members of an active or paused circle can read', () => {
    assert.equal(canReadFeed(ok), true);
    assert.equal(canReadFeed({ ...ok, circleStatus: 'paused' }), true);
    assert.equal(canReadFeed({ ...ok, circleStatus: 'archived' }), false);
    assert.equal(canReadFeed({ ...ok, membership: { status: 'pending', role: 'member' } }), false);
    assert.equal(canReadFeed({ ...ok, membership: null }), false);
  });

  test('writing needs active circle, verified ID, guidelines and an unblocked account', () => {
    assert.equal(writeBlockedReason(ok), null);
    assert.equal(writeBlockedReason({ ...ok, circleStatus: 'paused' }), 'circle_not_active');
    assert.equal(writeBlockedReason({ ...ok, verificationStatus: 'pending' }), 'verify_id');
    assert.equal(writeBlockedReason({ ...ok, guidelinesAccepted: false }), 'guidelines');
    assert.equal(writeBlockedReason({ ...ok, isBlocked: true }), 'blocked');
    assert.equal(writeBlockedReason({ ...ok, membership: { status: 'removed', role: 'member' } }), 'not_member');
  });

  test('hosts moderate, members do not', () => {
    assert.equal(isModerator({ membership: { status: 'active', role: 'host' } }), true);
    assert.equal(isModerator({ membership: member }), false);
    assert.equal(isModerator({ membership: { status: 'removed', role: 'host' } }), false);
  });
});

describe('reports', () => {
  test('held after 3 distinct reporters, or at once for child safety', () => {
    assert.equal(shouldHold({ distinctOpenReporters: 2, childSafetyReported: false }), false);
    assert.equal(shouldHold({ distinctOpenReporters: 3, childSafetyReported: false }), true);
    assert.equal(shouldHold({ distinctOpenReporters: 1, childSafetyReported: true }), true);
  });

  test('admin actions per target type', () => {
    assert.deepEqual(adminActionAllowed('dismiss', 'member'), { ok: true, reportStatus: 'dismissed' });
    assert.deepEqual(adminActionAllowed('remove_member', 'post'), { ok: true, reportStatus: 'actioned' });
    assert.deepEqual(adminActionAllowed('remove_content', 'comment'), { ok: true, reportStatus: 'actioned' });
    assert.deepEqual(adminActionAllowed('restore_content', 'post'), { ok: true, reportStatus: 'dismissed' });
    assert.equal(adminActionAllowed('remove_content', 'member').ok, false);
  });
});

describe('isVisibleTo', () => {
  const base = { status: 'visible' as const, deleted: false, authorId: 'a', viewerId: 'v' };
  test('visible content shows; removed / deleted never', () => {
    assert.equal(isVisibleTo(base), true);
    assert.equal(isVisibleTo({ ...base, status: 'removed' }), false);
    assert.equal(isVisibleTo({ ...base, status: 'removed', viewerId: 'a' }), false);
    assert.equal(isVisibleTo({ ...base, deleted: true }), false);
  });
  test('held content only to its author', () => {
    assert.equal(isVisibleTo({ ...base, status: 'held' }), false);
    assert.equal(isVisibleTo({ ...base, status: 'held', viewerId: 'a' }), true);
  });
});
