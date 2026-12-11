import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import type { CreateDemoBookingBody } from './demoBookings.schemas';
import { DEMO_DATE_MESSAGES, DEMO_TIMEZONE, demoDateProblem, demoSlotTimes, isDemoSlotTime } from './demoSlots';

const TABLE = 'demo_bookings';
const ACTIVE_STATUSES = ['requested', 'confirmed'];

export interface DemoSlotsDto {
  date: string;
  timezone: string;
  /** False when the date itself cannot be booked (past, too far, Sunday). */
  bookable: boolean;
  message?: string;
  slots: { time: string; available: boolean }[];
}

export interface DemoBookingResult {
  booked: true;
  date: string;
  time: string;
  timezone: string;
}

function isMissingTable(error: { code?: string }) {
  return error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42703';
}

function unavailable(error: unknown): never {
  logger.error({ err: error }, 'demo_bookings is missing; apply migration 20261213000036_demo_bookings.sql');
  throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Demo booking opens very soon. Please try again in a little while.');
}

/** Slots of one day with whether each is still free. */
export async function listDemoSlots(date: string, now: Date = new Date()): Promise<DemoSlotsDto> {
  const problem = demoDateProblem(date, now);
  if (problem) return { date, timezone: DEMO_TIMEZONE, bookable: false, message: DEMO_DATE_MESSAGES[problem], slots: [] };

  const { data, error } = await supabaseAdmin
    .from(TABLE)
    .select('slot_time')
    .eq('demo_date', date)
    .in('status', ACTIVE_STATUSES);
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load the available times. Please try again.');
  }
  // Postgres returns time as HH:MM:SS.
  const taken = new Set((data ?? []).map((r: { slot_time: string }) => String(r.slot_time).slice(0, 5)));
  return {
    date,
    timezone: DEMO_TIMEZONE,
    bookable: true,
    slots: demoSlotTimes().map((time) => ({ time, available: !taken.has(time) })),
  };
}

/** Books a free demo slot. A slot already held by another booking returns 409. */
export async function createDemoBooking(body: CreateDemoBookingBody, now: Date = new Date()): Promise<DemoBookingResult> {
  // Bots fill the hidden honeypot field: pretend success, store nothing.
  if (body.website && body.website.trim() !== '') {
    logger.info('Demo booking honeypot triggered; booking ignored');
    return { booked: true, date: body.date, time: body.time, timezone: DEMO_TIMEZONE };
  }

  const problem = demoDateProblem(body.date, now);
  if (problem) throw ApiError.badRequest(DEMO_DATE_MESSAGES[problem]);
  if (!isDemoSlotTime(body.time)) throw ApiError.badRequest('Please choose one of the available time slots.');

  const { error } = await supabaseAdmin.from(TABLE).insert({
    full_name: body.name,
    email: body.email,
    phone: body.phone,
    demo_date: body.date,
    slot_time: body.time,
    timezone: DEMO_TIMEZONE,
    source: 'landing_page',
  });

  if (error) {
    if (error.code === '23505') {
      throw ApiError.conflict('Sorry, that time was just booked by someone else. Please pick another slot.');
    }
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not book your demo. Please try again.');
  }
  return { booked: true, date: body.date, time: body.time, timezone: DEMO_TIMEZONE };
}
