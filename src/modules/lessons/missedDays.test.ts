import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { missedDayBody, missedDayParams } from './lessons.schemas';
import { deleteKidMissedDay, listKidMissedDays, saveKidMissedDay } from './lessons.service';

const KID = '11111111-1111-4111-8111-111111111111';
const PARENT = '22222222-2222-4222-8222-222222222222';

describe('missed day validation', () => {
  it('accepts a weekday, plan week and choice', () => {
    assert.deepEqual(missedDayBody.parse({ weekNumber: '3', day: 'Mon', choice: 'next_week' }), { weekNumber: 3, day: 'Mon', choice: 'next_week' });
  });
  it('rejects weekends, bad weeks and unknown choices', () => {
    assert.equal(missedDayBody.safeParse({ weekNumber: 3, day: 'Sat', choice: 'weekend' }).success, false);
    assert.equal(missedDayBody.safeParse({ weekNumber: 0, day: 'Mon', choice: 'weekend' }).success, false);
    assert.equal(missedDayBody.safeParse({ weekNumber: 3, day: 'Mon', choice: 'skip' }).success, false);
    assert.equal(missedDayParams.safeParse({ kidId: KID, weekNumber: '2', day: 'Fri' }).success, true);
  });
});

function mockDb(missedResult: { data?: unknown; error: { code?: string; message?: string } | null }) {
  const calls: { op: string; payload?: unknown; filters: [string, unknown][] }[] = [];
  mock.method(supabaseAdmin, 'from', (table: string) => {
    if (table === 'kids') {
      const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { id: KID, parent_id: PARENT }, error: null }) };
      return q;
    }
    assert.equal(table, 'kid_missed_days');
    const call = { op: '', payload: undefined as unknown, filters: [] as [string, unknown][] };
    calls.push(call);
    const q: any = {
      select: () => ((call.op ||= 'select'), q),
      eq: (c: string, v: unknown) => (call.filters.push([c, v]), q),
      order: () => q,
      upsert: async (payload: unknown) => ((call.op = 'upsert'), (call.payload = payload), { error: missedResult.error }),
      delete: () => ((call.op = 'delete'), q),
      then: (resolve: (v: unknown) => void) => resolve(missedResult),
    };
    return q;
  });
  return calls;
}

describe('missed day service', () => {
  afterEach(() => mock.restoreAll());

  it('lists missed days for the parent\'s child', async () => {
    mockDb({ data: [{ week_number: 2, day: 'Mon', choice: 'next_week', created_at: '2026-12-01' }], error: null });
    assert.deepEqual(await listKidMissedDays(PARENT, KID), { missedDays: [{ weekNumber: 2, day: 'Mon', choice: 'next_week', createdAt: '2026-12-01' }] });
  });

  it('saves a missed day (upsert by child + week + day)', async () => {
    const calls = mockDb({ data: [], error: null });
    await saveKidMissedDay(PARENT, KID, { weekNumber: 2, day: 'Tue', choice: 'weekend' });
    const up = calls.find((c) => c.op === 'upsert')!;
    assert.deepEqual({ ...(up.payload as object), updated_at: undefined }, { kid_id: KID, parent_id: PARENT, week_number: 2, day: 'Tue', choice: 'weekend', updated_at: undefined });
  });

  it('undo deletes exactly that day', async () => {
    const calls = mockDb({ data: [], error: null });
    await deleteKidMissedDay(PARENT, KID, 2, 'Tue');
    const del = calls.find((c) => c.op === 'delete')!;
    assert.deepEqual(del.filters, [['kid_id', KID], ['week_number', 2], ['day', 'Tue']]);
  });

  it('returns no missed days before the table exists, and 503 when saving', async () => {
    mockDb({ data: null, error: { code: 'PGRST205', message: 'missing' } });
    assert.deepEqual(await listKidMissedDays(PARENT, KID), { missedDays: [] });
    await assert.rejects(saveKidMissedDay(PARENT, KID, { weekNumber: 1, day: 'Mon', choice: 'weekend' }), (e: ApiError) => e.status === 503);
  });
});
