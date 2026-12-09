/**
 * DB row -> API DTO mappers for the activities domain.
 *
 * `ActivityListingDto` intentionally keeps the snake_case field names of the UI's
 * `ActivityListing` type (shared with the bundled Mumbai catalog), so the UI can merge
 * API rows and catalog rows without translation. Bookings use camelCase
 * (`ActivityBookingRecord`).
 */

export type ActivitySectionName = 'Class' | 'Workshop';
export type ActivityDeliveryFormat = 'In-Person Studio' | 'Outdoor Ground' | 'Online' | 'Hybrid';
/** One of the standard types, or a provider-defined fee option label. */
export type ActivityBookingType = string;

/** A provider-defined fee option, shown to parents as a Booking Type. */
export interface ActivityFeeStructureDto {
  id: string;
  label: string;
  amountInr: number;
  unit: string;
}

export interface ActivitySlotDto {
  id: string;
  label: string;
  days: string;
  timeRange: string;
  seatCapacity: number;
}

export interface ActivityListingDto {
  id: string;
  provider_key: string | null;
  section: ActivitySectionName;
  category: string;
  category_name: string;
  thumbnail_file: string;
  image_status: string;
  provider_name: string;
  offering_title: string;
  specialities: string;
  area: string;
  pincode: string;
  pincode_source: string;
  city: string;
  address: string | null;
  phone: string | null;
  phone_alt: string | null;
  website: string | null;
  instagram: string | null;
  age_min: number | null;
  age_max: number | null;
  price_min_inr: number | null;
  price_max_inr: number | null;
  price_unit: string;
  price_note: string | null;
  schedule: string | null;
  source_name: string | null;
  source_url: string | null;
  verification_status: string;
  total_seats: number;
  available_slots?: ActivitySlotDto[];
  fee_structures: ActivityFeeStructureDto[];
  booking_enabled: boolean;
  trial_available: boolean;
  delivery_format: ActivityDeliveryFormat;
  is_active: boolean;
}

export interface ActivityBookingDto {
  id: string;
  activityId: string;
  providerKey: string;
  providerName: string;
  offeringTitle: string;
  categoryName: string;
  section: ActivitySectionName;
  kidId: string;
  kidName: string;
  kidAge: number | null;
  parentId?: string;
  parentName?: string;
  parentEmail?: string;
  parentPhone?: string;
  slotId: string;
  timingSlotLabel: string;
  bookedDate: string | null;
  seatsBooked: number;
  bookingType: ActivityBookingType;
  feeEstimateInr: number;
  locationNote: string;
  parentNotes?: string;
  status: 'Confirmed' | 'Cancelled';
  createdAt: string;
}

export interface ProviderAddressDto {
  addressLine1: string;
  addressLine2: string;
  landmark: string;
  area: string;
  pincode: string;
  city: string;
  state: string;
}

type Row = Record<string, unknown>;

const str = (v: unknown, fallback = ''): string =>
  v === null || v === undefined || v === '' ? fallback : String(v);
const strOrNull = (v: unknown): string | null => (v ? String(v) : null);
const strOrUndef = (v: unknown): string | undefined => (v ? String(v) : undefined);

export function parseNullableInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? Math.trunc(num) : null;
}

function normalizeCategorySlug(raw: unknown): string {
  const val = String(raw || 'art-drawing').trim().toLowerCase();
  if (val === 'baking-cooking' || val === 'baking & cooking') return 'baking';
  if (val === 'mma & combat sports') return 'mma';
  if (val === 'theatre & acting') return 'theatre';
  if (val === 'art & drawing') return 'art-drawing';
  return val;
}

export function normalizeSlots(raw: unknown): ActivitySlotDto[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const parsed: ActivitySlotDto[] = [];
  raw.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Row;
    const days = str(obj.days, 'Sat, Sun').trim();
    const timeRange = str(obj.timeRange ?? obj.time_range, '10:00 – 11:30 AM').trim();
    const label = str(obj.label, `${days} · ${timeRange}`).trim();
    const seatCapacity = Math.max(1, Math.min(200, Number(obj.seatCapacity ?? obj.seat_capacity ?? 12) || 12));
    parsed.push({ id: str(obj.id, `slot-${i + 1}`), label, days, timeRange, seatCapacity });
  });
  return parsed.length > 0 ? parsed : undefined;
}

export function normalizeFeeStructures(raw: unknown): ActivityFeeStructureDto[] {
  if (!Array.isArray(raw)) return [];
  const parsed: ActivityFeeStructureDto[] = [];
  raw.forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Row;
    const label = str(obj.label).trim();
    const amount = Number(obj.amountInr ?? obj.amount_inr);
    if (!label || !Number.isFinite(amount) || amount < 0) return;
    parsed.push({
      id: str(obj.id, `fee-${i + 1}`),
      label,
      amountInr: Math.round(amount),
      unit: str(obj.unit, 'per_session'),
    });
  });
  return parsed;
}

export function mapActivityRow(row: Row): ActivityListingDto {
  const category = normalizeCategorySlug(row.category);
  const section: ActivitySectionName =
    String(row.section || '').trim().toLowerCase() === 'workshop' ? 'Workshop' : 'Class';
  const rawFormat = String(row.delivery_format || 'In-Person Studio');
  const deliveryFormat: ActivityDeliveryFormat =
    rawFormat === 'Outdoor Ground' || rawFormat === 'Online' || rawFormat === 'Hybrid'
      ? rawFormat
      : 'In-Person Studio';

  return {
    id: String(row.id),
    provider_key: strOrNull(row.provider_key),
    section,
    category,
    category_name: str(row.category_name, category),
    thumbnail_file: str(row.thumbnail_file, `category-thumbnails/${category}.png`),
    image_status: str(row.image_status, 'none - request photo from provider'),
    provider_name: str(row.provider_name ?? row.business_name),
    offering_title: str(row.offering_title),
    specialities: str(row.specialities),
    area: str(row.area),
    pincode: str(row.pincode),
    pincode_source: str(row.pincode_source, 'listed'),
    city: str(row.city, 'Mumbai'),
    address: strOrNull(row.address),
    phone: strOrNull(row.phone),
    phone_alt: strOrNull(row.phone_alt),
    website: strOrNull(row.website),
    instagram: strOrNull(row.instagram),
    age_min: parseNullableInt(row.age_min),
    age_max: parseNullableInt(row.age_max),
    price_min_inr: parseNullableInt(row.price_min_inr),
    price_max_inr: parseNullableInt(row.price_max_inr),
    price_unit: str(row.price_unit, 'unknown'),
    price_note: strOrNull(row.price_note),
    schedule: strOrNull(row.schedule),
    source_name: strOrNull(row.source_name),
    source_url: strOrNull(row.source_url),
    verification_status: str(row.verification_status, 'unverified'),
    total_seats: Math.max(1, Number(row.total_seats ?? 12) || 12),
    available_slots: normalizeSlots(row.available_slots),
    fee_structures: normalizeFeeStructures(row.fee_structures),
    booking_enabled: row.booking_enabled !== false,
    trial_available: row.trial_available !== false,
    delivery_format: deliveryFormat,
    is_active: row.is_active !== false,
  };
}

/**
 * Server-side twin of the UI's `getEffectiveActivitySlots` (data/mumbaiActivitiesCatalog.ts):
 * listings without explicit slots expose deterministic default slots. Keep the ids/labels in
 * sync so slot ids chosen in the UI resolve to the same slot (and capacity) here.
 */
export function getEffectiveSlots(item: ActivityListingDto): ActivitySlotDto[] {
  if (Array.isArray(item.available_slots) && item.available_slots.length > 0) {
    return item.available_slots;
  }
  const seats = Math.max(1, item.total_seats || 12);
  const sched = (item.schedule || '').trim();
  if (sched && sched.toLowerCase() !== 'schedule on request') {
    const lower = sched.toLowerCase();
    return [
      {
        id: `${item.id}-default-1`,
        label: sched,
        days: lower.includes('weekend') || lower.includes('sat') || lower.includes('sun') ? 'Sat, Sun' : 'Tue, Thu, Sat',
        timeRange: sched,
        seatCapacity: seats,
      },
    ];
  }
  if (item.section === 'Workshop') {
    return [
      { id: `${item.id}-slot-sat`, label: 'Sat · 10:30 AM – 12:30 PM', days: 'Sat', timeRange: '10:30 AM – 12:30 PM', seatCapacity: seats },
      { id: `${item.id}-slot-sun`, label: 'Sun · 04:00 – 06:00 PM', days: 'Sun', timeRange: '04:00 – 06:00 PM', seatCapacity: seats },
    ];
  }
  return [
    { id: `${item.id}-slot-wk`, label: 'Tue, Thu · 04:30 – 06:00 PM', days: 'Tue, Thu', timeRange: '04:30 – 06:00 PM', seatCapacity: seats },
    { id: `${item.id}-slot-we`, label: 'Sat, Sun · 10:00 – 11:30 AM', days: 'Sat, Sun', timeRange: '10:00 – 11:30 AM', seatCapacity: seats },
  ];
}

export function mapBookingRow(row: Row): ActivityBookingDto {
  const bookingType: ActivityBookingType = String(row.booking_type || '').trim() || 'Trial Session';

  return {
    id: str(row.booking_key ?? row.id),
    activityId: str(row.activity_id),
    providerKey: str(row.provider_key ?? row.activity_id),
    providerName: str(row.provider_name),
    offeringTitle: str(row.offering_title),
    categoryName: str(row.category_name),
    section: row.section === 'Workshop' ? 'Workshop' : 'Class',
    kidId: str(row.kid_id),
    kidName: str(row.kid_name, 'Student'),
    kidAge: parseNullableInt(row.kid_age),
    parentId: strOrUndef(row.parent_id),
    parentName: strOrUndef(row.parent_name),
    parentEmail: strOrUndef(row.parent_email),
    parentPhone: strOrUndef(row.parent_phone),
    slotId: str(row.slot_id),
    timingSlotLabel: str(row.timing_slot_label),
    bookedDate: row.booked_date ? String(row.booked_date).slice(0, 10) : null,
    seatsBooked: Math.max(1, Number(row.seats_booked) || 1),
    bookingType,
    feeEstimateInr: Number(row.fee_estimate_inr) || 0,
    locationNote: str(row.location_note),
    parentNotes: strOrUndef(row.parent_notes),
    status: row.status === 'Cancelled' ? 'Cancelled' : 'Confirmed',
    createdAt: str(row.created_at, new Date().toISOString()),
  };
}

export function mapAddressRow(row: Row): ProviderAddressDto {
  return {
    addressLine1: str(row.address_line1),
    addressLine2: str(row.address_line2),
    landmark: str(row.landmark),
    area: str(row.area),
    pincode: str(row.pincode),
    city: str(row.city),
    state: str(row.state),
  };
}
