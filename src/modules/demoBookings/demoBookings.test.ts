import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { createDemoBookingBody } from './demoBookings.schemas';
import { createDemoBooking, listDemoSlots } from './demoBookings.service';
import { addDays, demoDateProblem, demoSlotTimes, todayInIndia } from './demoSlots';

// Thursday 10 Dec 2026, 23:00 India time (17:30 UTC).
const NOW = new Date('2026-12-10T17:30:00Z');

describe('demo slots', () => {
  it('runs 30-minute slots from 10:00 to 19:30', () => {
    const slots = demoSlotTimes();
    assert.equal(slots[0], '10:00');
    assert.equal(slots.at(-1), '19:30');
    assert.equal(slots.length, 20);
  });

  it('uses the India date, not UTC', () => {
    assert.equal(todayInIndia(new Date('2026-12-10T19:00:00Z')), '2026-12-11'); // 00:30 IST
    assert.equal(todayInIndia(NOW), '2026-12-10');
  });

  it('allows tomorrow to 30 days ahead, Monday to Saturday', () => {
    assert.equal(demoDateProblem('2026-12-10', NOW), 'too_soon');
    assert.equal(demoDateProblem('2026-12-11', NOW), null); // Friday
    assert.equal(demoDateProblem('2026-12-13', NOW), 'closed_day'); // Sunday
    assert.equal(demoDateProblem(addDays('2026-12-10', 30), NOW), null); // Saturday 9 Jan 2027, the last day
    assert.equal(demoDateProblem(addDays('2026-12-10', 31), NOW), 'too_far');
    assert.equal(demoDateProblem('2026-02-30', NOW), 'invalid');
    assert.equal(demoDateProblem('11-12-2026', NOW), 'invalid');
  });
});

describe('createDemoBookingBody', () => {
  const base = { name: '  Priya Sharma ', email: ' Priya@Example.COM ', date: '2026-12-11', time: '10:30' };

  it('normalises name, email and Indian mobile numbers', () => {
    for (const phone of ['98765 43210', '+91 98765-43210', '919876543210', '09876543210', '(987) 654-3210']) {
      const parsed = createDemoBookingBody.parse({ ...base, phone });
      assert.equal(parsed.phone, '+919876543210', phone);
      assert.equal(parsed.name, 'Priya Sharma');
      assert.equal(parsed.email, 'priya@example.com');
    }
  });

  it('rejects invalid phone numbers, missing fields and bad dates', () => {
    for (const phone of ['12345', '5876543210', '98765432101', 'abc']) {
      assert.equal(createDemoBookingBody.safeParse({ ...base, phone }).success, false, phone);
    }
    assert.equal(createDemoBookingBody.safeParse({ ...base, phone: '9876543210', name: 'A' }).success, false);
    assert.equal(createDemoBookingBody.safeParse({ ...base, phone: '9876543210', date: '11/12/2026' }).success, false);
    assert.equal(createDemoBookingBody.safeParse({ ...base, phone: '9876543210', time: '10:30am' }).success, false);
  });
});

function mockTable(result: { data?: unknown; error: { code?: string; message?: string } | null }) {
  const calls: { op: string; payload?: unknown }[] = [];
  mock.method(supabaseAdmin, 'from', (table: string) => {
    assert.equal(table, 'demo_bookings');
    const query = {
      select: () => query,
      eq: () => query,
      in: async () => result,
      insert: async (payload: unknown) => {
        calls.push({ op: 'insert', payload });
        return result;
      },
    };
    return query;
  });
  return calls;
}

describe('demo booking service', () => {
  afterEach(() => mock.restoreAll());

  it('marks taken slots as unavailable', async () => {
    mockTable({ data: [{ slot_time: '10:30:00' }], error: null });
    const day = await listDemoSlots('2026-12-11', NOW);
    assert.equal(day.bookable, true);
    assert.equal(day.slots.find((s) => s.time === '10:30')?.available, false);
    assert.equal(day.slots.find((s) => s.time === '11:00')?.available, true);
  });

  it('returns a closed day without querying', async () => {
    const day = await listDemoSlots('2026-12-13', NOW);
    assert.equal(day.bookable, false);
    assert.equal(day.slots.length, 0);
    assert.match(day.message ?? '', /Monday to Saturday/);
  });

  it('stores a booking', async () => {
    const calls = mockTable({ error: null });
    const res = await createDemoBooking(
      { name: 'Priya', email: 'p@x.co', phone: '+919876543210', date: '2026-12-11', time: '10:30' },
      NOW
    );
    assert.deepEqual(res, { booked: true, date: '2026-12-11', time: '10:30', timezone: 'Asia/Kolkata' });
    assert.deepEqual(calls[0].payload, {
      full_name: 'Priya', email: 'p@x.co', phone: '+919876543210', demo_date: '2026-12-11', slot_time: '10:30',
      timezone: 'Asia/Kolkata', source: 'landing_page',
    });
  });

  it('returns 409 when the slot was just taken', async () => {
    mockTable({ error: { code: '23505', message: 'duplicate key' } });
    await assert.rejects(
      createDemoBooking({ name: 'Priya', email: 'p@x.co', phone: '+919876543210', date: '2026-12-11', time: '10:30' }, NOW),
      (err: ApiError) => err.status === 409
    );
  });

  it('rejects closed days and unknown times', async () => {
    const body = { name: 'Priya', email: 'p@x.co', phone: '+919876543210', time: '10:30' };
    await assert.rejects(createDemoBooking({ ...body, date: '2026-12-13' }, NOW), (err: ApiError) => err.status === 400);
    await assert.rejects(createDemoBooking({ ...body, date: '2026-12-11', time: '10:15' }, NOW), (err: ApiError) => err.status === 400);
  });

  it('ignores the honeypot without storing', async () => {
    const calls = mockTable({ error: null });
    await createDemoBooking({ name: 'Bot', email: 'b@x.co', phone: '+919876543210', date: '2026-12-11', time: '10:30', website: 'spam' }, NOW);
    assert.equal(calls.length, 0);
  });

  it('returns 503 when the table is not created yet', async () => {
    mockTable({ error: { code: 'PGRST205', message: 'missing' } });
    await assert.rejects(
      createDemoBooking({ name: 'Priya', email: 'p@x.co', phone: '+919876543210', date: '2026-12-11', time: '10:30' }, NOW),
      (err: ApiError) => err.status === 503
    );
  });
});
