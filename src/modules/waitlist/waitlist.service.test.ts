import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { joinWaitlistBody } from './waitlist.schemas';
import { joinWaitlist } from './waitlist.service';

type UpsertCall = { row: Record<string, unknown>; options: Record<string, unknown> };

function mockUpsert(result: { error: { code?: string; message?: string } | null }) {
  const calls: UpsertCall[] = [];
  mock.method(supabaseAdmin, 'from', (table: string) => {
    assert.equal(table, 'launch_waitlist');
    return {
      upsert: async (row: Record<string, unknown>, options: Record<string, unknown>) => {
        calls.push({ row, options });
        return result;
      },
    };
  });
  return calls;
}

describe('joinWaitlistBody', () => {
  it('normalises the email and accepts an optional stage', () => {
    const parsed = joinWaitlistBody.parse({ email: '  Parent@Example.COM ', pincode: '400 053', childStage: 'LEVEL_B' });
    assert.equal(parsed.email, 'parent@example.com');
    assert.equal(parsed.childStage, 'LEVEL_B');
    assert.equal(parsed.pincode, '400053');
  });

  it('requires a valid 6-digit PIN code', () => {
    assert.equal(joinWaitlistBody.safeParse({ email: 'a@b.co' }).success, false);
    for (const pincode of ['40005', '4000531', '012345', 'abcdef']) {
      assert.equal(joinWaitlistBody.safeParse({ email: 'a@b.co', pincode }).success, false, pincode);
    }
  });

  it('accepts known features only and removes duplicates', () => {
    const parsed = joinWaitlistBody.parse({ email: 'a@b.co', pincode: '400053', interestedFeatures: ['kid_videos', 'kid_videos', 'community'] });
    assert.deepEqual(parsed.interestedFeatures, ['kid_videos', 'community']);
    assert.equal(joinWaitlistBody.safeParse({ email: 'a@b.co', pincode: '400053', interestedFeatures: ['teleport'] }).success, false);
  });

  it('rejects invalid emails and unknown stages', () => {
    assert.equal(joinWaitlistBody.safeParse({ email: 'not-an-email', pincode: '400053' }).success, false);
    assert.equal(joinWaitlistBody.safeParse({ email: 'a@b.co', pincode: '400053', childStage: 'CLASS_12' }).success, false);
  });
});

describe('joinWaitlist', () => {
  afterEach(() => mock.restoreAll());

  it('stores the email with the class and features (one row per email, same response)', async () => {
    const calls = mockUpsert({ error: null });
    const result = await joinWaitlist({
      email: 'parent@example.com',
      pincode: '400053',
      childStage: 'LEVEL_A',
      interestedFeatures: ['create_tests', 'book_tutors'],
    });
    assert.deepEqual(result, { joined: true });
    assert.deepEqual(calls[0].row, {
      email: 'parent@example.com',
      pincode: '400053',
      source: 'coming_soon',
      child_stage: 'LEVEL_A',
      interested_features: ['create_tests', 'book_tutors'],
    });
    assert.deepEqual(calls[0].options, { onConflict: 'email' });
  });

  it('does not overwrite earlier answers with empty ones', async () => {
    const calls = mockUpsert({ error: null });
    await joinWaitlist({ email: 'parent@example.com', pincode: '400053', interestedFeatures: [] });
    assert.deepEqual(calls[0].row, { email: 'parent@example.com', pincode: '400053', source: 'coming_soon' });
  });

  it('ignores bot submissions that fill the honeypot', async () => {
    const calls = mockUpsert({ error: null });
    assert.deepEqual(await joinWaitlist({ email: 'bot@example.com', pincode: '400053', website: 'http://spam' }), { joined: true });
    assert.equal(calls.length, 0);
  });

  it('returns 503 while the table has not been created yet', async () => {
    mockUpsert({ error: { code: 'PGRST205', message: 'Could not find the table' } });
    await assert.rejects(
      joinWaitlist({ email: 'parent@example.com', pincode: '400053' }),
      (err) => err instanceof ApiError && err.status === 503 && err.code === 'SERVICE_UNAVAILABLE'
    );
  });
});
