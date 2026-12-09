import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { decideJoin, decideMemberAction, joinBlockedReason } from './membershipRules';

const base = {
  verificationStatus: 'verified',
  isBlocked: false,
  circleStatus: 'active',
  withinArea: true,
  joinPolicy: 'open_nearby' as const,
  membership: null,
};

describe('decideJoin', () => {
  test('verified parent inside an open active circle joins immediately', () => {
    assert.deepEqual(decideJoin(base), { ok: true, next: 'active', unchanged: false });
  });

  test('on-request circle creates a pending request', () => {
    assert.deepEqual(decideJoin({ ...base, joinPolicy: 'request' }), { ok: true, next: 'pending', unchanged: false });
  });

  test('ID verification is required (unverified, pending review, rejected)', () => {
    for (const verificationStatus of ['unverified', 'pending', 'rejected']) {
      const d = decideJoin({ ...base, verificationStatus });
      assert.equal(d.ok, false, verificationStatus);
      if (!d.ok) {
        assert.equal(d.httpStatus, 403);
        assert.match(d.message, /Government ID/);
      }
    }
  });

  test('circle must be active and cover the parent PIN code', () => {
    const paused = decideJoin({ ...base, circleStatus: 'paused' });
    assert.equal(paused.ok, false);
    if (!paused.ok) assert.equal(paused.httpStatus, 409);
    const outside = decideJoin({ ...base, withinArea: false });
    assert.equal(outside.ok, false);
    if (!outside.ok) assert.match(outside.message, /outside this circle/);
  });

  test('joining again is a no-op for members and pending requests', () => {
    assert.deepEqual(decideJoin({ ...base, membership: 'active' }), { ok: true, next: 'active', unchanged: true });
    assert.deepEqual(decideJoin({ ...base, membership: 'pending', verificationStatus: 'unverified' }), {
      ok: true,
      next: 'pending',
      unchanged: true,
    });
  });

  test('a removed member cannot rejoin; a member who left or was declined can', () => {
    const removed = decideJoin({ ...base, membership: 'removed' });
    assert.equal(removed.ok, false);
    if (!removed.ok) assert.match(removed.message, /removed/);
    assert.equal(decideJoin({ ...base, membership: 'left' }).ok, true);
    assert.equal(decideJoin({ ...base, membership: 'rejected' }).ok, true);
  });

  test('blocked accounts cannot join', () => {
    assert.equal(decideJoin({ ...base, isBlocked: true }).ok, false);
  });
});

describe('joinBlockedReason', () => {
  test('maps verification states to UI reasons', () => {
    assert.equal(joinBlockedReason({ verificationStatus: 'verified', membership: null }), null);
    assert.equal(joinBlockedReason({ verificationStatus: 'unverified', membership: null }), 'verify_id');
    assert.equal(joinBlockedReason({ verificationStatus: 'pending', membership: null }), 'id_pending');
    assert.equal(joinBlockedReason({ verificationStatus: 'rejected', membership: null }), 'id_rejected');
    assert.equal(joinBlockedReason({ verificationStatus: 'verified', membership: 'removed' }), 'removed');
    assert.equal(joinBlockedReason({ verificationStatus: 'unverified', membership: 'active' }), null);
  });
});

describe('decideMemberAction', () => {
  const pending = { status: 'pending' as const, role: 'member' as const };
  const active = { status: 'active' as const, role: 'member' as const };

  test('approve / reject only apply to pending requests', () => {
    assert.deepEqual(decideMemberAction('approve', pending), { ok: true, status: 'active', role: 'member' });
    assert.deepEqual(decideMemberAction('reject', pending), { ok: true, status: 'rejected', role: 'member' });
    assert.equal(decideMemberAction('approve', active).ok, false);
  });

  test('remove drops host role; restore brings a removed member back', () => {
    assert.deepEqual(decideMemberAction('remove', { status: 'active', role: 'host' }), {
      ok: true,
      status: 'removed',
      role: 'member',
    });
    assert.deepEqual(decideMemberAction('restore', { status: 'removed', role: 'member' }), {
      ok: true,
      status: 'active',
      role: 'member',
    });
    assert.equal(decideMemberAction('restore', active).ok, false);
  });

  test('only active members can be made hosts', () => {
    assert.deepEqual(decideMemberAction('make_host', active), { ok: true, status: 'active', role: 'host' });
    assert.equal(decideMemberAction('make_host', pending).ok, false);
  });
});
