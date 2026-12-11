/**
 * Free demo session slots (India time, Asia/Kolkata):
 *   - Monday to Saturday (no Sundays)
 *   - 30-minute sessions starting 10:00 to 19:30 (the last one ends at 20:00)
 *   - bookable from tomorrow up to DEMO_BOOKING_DAYS_AHEAD days ahead
 * Keep in sync with gharshala-ui/src/lib/api/demoBookings.ts (used only to draw the calendar;
 * the backend is the source of truth).
 */
export const DEMO_TIMEZONE = 'Asia/Kolkata';
export const DEMO_SLOT_MINUTES = 30;
export const DEMO_FIRST_SLOT = '10:00';
export const DEMO_LAST_SLOT = '19:30';
export const DEMO_BOOKING_DAYS_AHEAD = 30;
/** 0 = Sunday ... 6 = Saturday. */
export const DEMO_DAYS_OF_WEEK = [1, 2, 3, 4, 5, 6] as const;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const toHhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Every slot start time of a demo day, e.g. ['10:00', '10:30', ..., '19:30']. */
export function demoSlotTimes(): string[] {
  const out: string[] = [];
  for (let m = toMinutes(DEMO_FIRST_SLOT); m <= toMinutes(DEMO_LAST_SLOT); m += DEMO_SLOT_MINUTES) out.push(toHhmm(m));
  return out;
}

export function isDemoSlotTime(time: string): boolean {
  return demoSlotTimes().includes(time);
}

/** Today's date in India as YYYY-MM-DD. */
export function todayInIndia(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DEMO_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export type DemoDateProblem = 'invalid' | 'too_soon' | 'too_far' | 'closed_day';

/** Why a date cannot be booked, or null when it can. */
export function demoDateProblem(date: string, now: Date = new Date()): DemoDateProblem | null {
  if (!isRealDate(date)) return 'invalid';
  const today = todayInIndia(now);
  if (date <= today) return 'too_soon';
  if (date > addDays(today, DEMO_BOOKING_DAYS_AHEAD)) return 'too_far';
  const [y, m, d] = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (!(DEMO_DAYS_OF_WEEK as readonly number[]).includes(weekday)) return 'closed_day';
  return null;
}

export const DEMO_DATE_MESSAGES: Record<DemoDateProblem, string> = {
  invalid: 'Please choose a valid date.',
  too_soon: 'Please choose a date from tomorrow onwards.',
  too_far: `Please choose a date within the next ${DEMO_BOOKING_DAYS_AHEAD} days.`,
  closed_day: 'Demo sessions run Monday to Saturday. Please choose another day.',
};
