/**
 * Activities domain service: public directory, seat counts and parent-side bookings.
 * Provider-portal operations live in `activity-provider.service.ts`.
 *
 * Since migration 20261122000018 `public.activity_provider_accounts` is the single source
 * of truth for listings (the legacy `public.activities` table is no longer read).
 */
import { assertKidOwnedByParent } from '../../lib/ownership';
import { isValidUuid, supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { randomToken } from '../../utils/crypto';
import {
  getEffectiveSlots,
  mapActivityRow,
  mapBookingRow,
  normalizeFeeStructures,
  type ActivityBookingDto,
  type ActivityListingDto,
} from './activities.mappers';
import { ACTIVITY_BOOKING_TYPES, type CreateBookingBody } from './activities.schemas';

/** Safe public listing columns (never credentials, session hashes or the owner's email). */
export const PUBLIC_LISTING_COLUMNS = [
  'id',
  'provider_key',
  'section',
  'category',
  'category_name',
  'thumbnail_file',
  'image_status',
  'provider_name:business_name',
  'offering_title',
  'specialities',
  'area',
  'pincode',
  'pincode_source',
  'city',
  'address',
  'phone',
  'phone_alt',
  'website',
  'instagram',
  'age_min',
  'age_max',
  'price_min_inr',
  'price_max_inr',
  'price_unit',
  'price_note',
  'schedule',
  'source_name',
  'source_url',
  'verification_status',
  'total_seats',
  'available_slots',
  'fee_structures',
  'booking_enabled',
  'trial_available',
  'delivery_format',
  'is_active',
].join(', ');

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Public directory
// ---------------------------------------------------------------------------

/** All active, non-blocked, non-deleted listings (deduplicated by provider_key). */
export async function listPublicActivities(): Promise<ActivityListingDto[]> {
  const [{ data, error }, { data: feeRows, error: feeError }] = await Promise.all([
    supabaseAdmin.rpc('fetch_public_activity_providers'),
    // The directory RPC predates fee options, so fetch them alongside and merge by id.
    supabaseAdmin.from('activity_provider_accounts').select('id, fee_structures').eq('is_active', true),
  ]);
  if (error) throw ApiError.fromSupabase(error, 'Could not load the activities directory.');
  if (feeError) throw ApiError.fromSupabase(feeError, 'Could not load activity fee options.');
  const feesById = new Map(((feeRows ?? []) as Row[]).map((r) => [String(r.id), r.fee_structures]));

  const byKey = new Map<string, ActivityListingDto>();
  for (const row of (data ?? []) as Row[]) {
    const item = mapActivityRow(row);
    item.fee_structures = normalizeFeeStructures(feesById.get(item.id));
    if (item.is_active === false) continue;
    byKey.set(item.provider_key || item.id, item);
  }
  return Array.from(byKey.values());
}

/** Looks up a public (active, not blocked/deleted) listing by provider_key. */
async function findPublicListingRow(column: 'provider_key' | 'id' | 'migrated_activity_id', value: string) {
  const { data, error } = await supabaseAdmin
    .from('activity_provider_accounts')
    .select(PUBLIC_LISTING_COLUMNS)
    .eq(column, value)
    .eq('is_active', true)
    .eq('is_blocked', false)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load activity listing.');
  return (data as Row | null) ?? null;
}

export async function getPublicActivityByKey(providerKey: string): Promise<ActivityListingDto> {
  const row = await findPublicListingRow('provider_key', providerKey);
  if (!row) throw ApiError.notFound('Activity listing not found.');
  return mapActivityRow(row);
}

async function resolveBookableListing(providerKey?: string, activityId?: string): Promise<ActivityListingDto> {
  let row: Row | null = null;
  if (providerKey) row = await findPublicListingRow('provider_key', providerKey);
  if (!row && activityId) {
    row = await findPublicListingRow('provider_key', activityId);
    if (!row && isValidUuid(activityId)) {
      row =
        (await findPublicListingRow('id', activityId)) ??
        (await findPublicListingRow('migrated_activity_id', activityId));
    }
  }
  if (!row) throw ApiError.notFound('This activity is no longer available for booking.');
  return mapActivityRow(row);
}

// ---------------------------------------------------------------------------
// Seat counts
// ---------------------------------------------------------------------------

/**
 * Confirmed seats per `${activityId|providerKey}::${slotId}` and
 * `${activityId|providerKey}::label::${normalised slot label}` (same keys the UI used before).
 * Only aggregate numbers are returned — no booking or parent details.
 */
export async function getSeatCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const add = (key: string, seats: number) => {
    if (key) counts[key] = (counts[key] || 0) + seats;
  };

  const pageSize = 1000;
  const seen = new Set<string>();
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabaseAdmin
      .from('activity_bookings')
      .select('booking_key, activity_id, provider_key, slot_id, timing_slot_label, seats_booked')
      .eq('status', 'Confirmed')
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw ApiError.fromSupabase(error, 'Could not load activity seat counts.');
    const rows = (data ?? []) as Row[];

    for (const row of rows) {
      const bookingKey = String(row.booking_key || '');
      if (bookingKey) {
        if (seen.has(bookingKey)) continue;
        seen.add(bookingKey);
      }
      const activityId = String(row.activity_id || '');
      const providerKey = String(row.provider_key || '');
      const slotId = String(row.slot_id || '');
      const label = String(row.timing_slot_label || '').trim().toLowerCase();
      const seats = Math.max(1, Number(row.seats_booked) || 1);

      if (activityId && slotId) add(`${activityId}::${slotId}`, seats);
      if (providerKey && slotId && providerKey !== activityId) add(`${providerKey}::${slotId}`, seats);
      if (activityId && label) add(`${activityId}::label::${label}`, seats);
      if (providerKey && label && providerKey !== activityId) add(`${providerKey}::label::${label}`, seats);
    }

    if (rows.length < pageSize) break;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Parent bookings
// ---------------------------------------------------------------------------

export async function listBookingsForKid(parentId: string, kidId: string): Promise<ActivityBookingDto[]> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from('activity_bookings')
    .select('*')
    .eq('kid_id', kidId)
    .order('created_at', { ascending: false });
  if (error) throw ApiError.fromSupabase(error, 'Could not load activity bookings.');
  return ((data ?? []) as Row[]).map(mapBookingRow);
}

/**
 * Books seats in an activity slot for one of the parent's kids. Listing details, slot
 * capacity, kid and parent identity and the fee estimate are all resolved server-side —
 * nothing security- or seat-relevant is taken from the request body.
 */
export async function createBooking(parentId: string, body: CreateBookingBody): Promise<ActivityBookingDto> {
  const kid = await assertKidOwnedByParent(body.kidId, parentId);
  const listing = await resolveBookableListing(body.providerKey, body.activityId);

  if (listing.booking_enabled === false) {
    throw ApiError.badRequest('Online booking is currently paused for this activity.');
  }

  const slot = getEffectiveSlots(listing).find((s) => s.id === body.slotId);
  if (!slot) throw ApiError.badRequest('The selected timing slot is no longer available. Please choose another slot.');

  const { data: parent, error: parentError } = await supabaseAdmin
    .from('users')
    .select('full_name, email, phone')
    .eq('id', parentId)
    .maybeSingle();
  if (parentError) throw ApiError.fromSupabase(parentError, 'Could not load parent profile.');

  const seats = body.seatsBooked;
  const capacity = Math.max(1, slot.seatCapacity || listing.total_seats || 12);
  // Price comes from the provider's fee option the parent picked; listings without fee
  // options keep the standard booking types priced at the listing's base fee.
  let bookingType = body.bookingType;
  let unitFee = listing.price_min_inr ?? listing.price_max_inr ?? 0;
  if (listing.fee_structures.length > 0) {
    const fee = listing.fee_structures.find((f) => f.id === body.feeStructureId);
    if (!fee) throw ApiError.badRequest('Please choose one of the booking types offered by this provider.');
    bookingType = fee.label;
    unitFee = fee.amountInr;
  } else if (!(ACTIVITY_BOOKING_TYPES as readonly string[]).includes(bookingType)) {
    throw ApiError.badRequest('Invalid booking type.');
  }
  const locationNote = [listing.area, listing.city, listing.pincode ? `(${listing.pincode})` : '']
    .filter(Boolean)
    .join(', ');
  const kidAge = Number(kid.age_years);

  const { data, error } = await supabaseAdmin.rpc('create_activity_booking_with_seats', {
    p_booking_key: `abk-${Date.now()}-${randomToken(4)}`,
    p_activity_id: listing.id,
    p_provider_key: listing.provider_key || listing.id,
    p_provider_name: listing.provider_name,
    p_offering_title: listing.offering_title,
    p_category_name: listing.category_name,
    p_section: listing.section,
    p_kid_id: kid.id,
    p_kid_name: kid.name,
    p_kid_age: Number.isFinite(kidAge) ? kidAge : null,
    p_parent_id: parentId,
    p_parent_name: parent?.full_name ?? null,
    p_parent_email: parent?.email ?? null,
    p_parent_phone: parent?.phone ?? null,
    p_slot_id: slot.id,
    p_timing_slot_label: slot.label,
    p_booked_date: body.bookedDate || null,
    p_seats_booked: seats,
    p_booking_type: bookingType,
    p_fee_estimate_inr: Math.max(0, Math.round(unitFee * seats)),
    p_location_note: locationNote,
    p_parent_notes: body.parentNotes ?? null,
    p_slot_capacity: capacity,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not confirm your activity booking.');

  const row = (Array.isArray(data) ? data[0] : data) as Row | null;
  if (!row) throw ApiError.internal('Could not confirm your activity booking.');
  return mapBookingRow(row);
}
