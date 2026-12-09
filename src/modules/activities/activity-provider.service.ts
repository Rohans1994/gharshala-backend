/**
 * Activity Provider portal service: registration, login, sign-out, own listing,
 * profile publishing and booking management.
 *
 * Login/registration RPCs return a raw DB session token; it is embedded as `sid` in the
 * backend JWT and forwarded as `p_session_token` to the `*_for_session` RPCs, which keeps
 * their built-in ownership checks (and lets sign-out / admin block revoke access).
 */
import { signAccessToken } from '../../lib/jwt';
import { supabaseAdmin } from '../../lib/supabase';
import type { VerifiedAccessToken } from '../../lib/jwt';
import { ApiError } from '../../utils/ApiError';
import { authorizeEmailVerification } from '../auth/otp.service';
import {
  mapActivityRow,
  mapAddressRow,
  mapBookingRow,
  type ActivityBookingDto,
  type ActivityListingDto,
  type ActivitySlotDto,
  type ProviderAddressDto,
} from './activities.mappers';
import type { LoginProviderBody, RegisterProviderBody, SaveProfileBody } from './activities.schemas';
import { PUBLIC_LISTING_COLUMNS } from './activities.service';

type Row = Record<string, unknown>;

/** Mirrors the UI `ActivityProviderSession` type; `sessionToken` is the backend JWT. */
export interface ActivityProviderSessionDto {
  accountId: string;
  providerKey: string;
  ownerName: string;
  businessName: string;
  email: string;
  phone?: string;
  profileCompleted: boolean;
  sessionToken: string;
  source: 'supabase';
}

export interface ProviderAuthResult {
  session: ActivityProviderSessionDto;
  expiresAt: string;
}

function requireSid(auth: VerifiedAccessToken): string {
  if (!auth.sid) throw ApiError.tokenExpired();
  return auth.sid;
}

function issueSession(row: Row | null | undefined): ProviderAuthResult {
  if (!row?.session_token || !row.account_id) {
    throw ApiError.internal('Could not start an activity provider session.');
  }
  const accountId = String(row.account_id);
  const providerKey = String(row.provider_key);
  const email = String(row.email ?? '').toLowerCase();
  const ownerName = String(row.owner_name ?? '');
  const { token, expiresAt } = signAccessToken({
    sub: accountId,
    role: 'activity_provider',
    email,
    name: ownerName,
    sid: String(row.session_token),
    key: providerKey,
  });
  return {
    session: {
      accountId,
      providerKey,
      ownerName,
      businessName: String(row.business_name ?? ''),
      email,
      phone: row.phone ? String(row.phone) : undefined,
      profileCompleted: Boolean(row.profile_completed),
      sessionToken: token,
      source: 'supabase',
    },
    expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export async function register(body: RegisterProviderBody): Promise<ProviderAuthResult> {
  const otpCode = (body.otpCode || '').replace(/\D/g, '');
  if (otpCode.length !== 6 && !body.otpVerificationToken) {
    throw ApiError.badRequest('Please enter and verify the 6-digit OTP sent to your email.');
  }
  // Throws unless the email was verified; consume only after the account row exists.
  const consume = authorizeEmailVerification({
    email: body.email,
    accountType: 'activity',
    verificationToken: body.otpVerificationToken,
    otpCode,
  });

  const ownerName = body.ownerName.trim();
  const { data, error } = await supabaseAdmin.rpc('register_activity_provider_account', {
    p_owner_name: ownerName,
    p_business_name: body.businessName.trim() || `${ownerName} Activity Studio`,
    p_email: body.email,
    p_password: body.password,
    p_phone: body.phone ?? null,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not create activity provider account.');

  const result = issueSession((Array.isArray(data) ? data[0] : data) as Row | null);
  consume();
  return result;
}

export async function login(body: LoginProviderBody): Promise<ProviderAuthResult> {
  const { data, error } = await supabaseAdmin.rpc('verify_activity_provider_login', {
    p_email: body.email,
    p_password: body.password,
  });
  if (error) {
    // Business-rule messages (wrong password, blocked, ...) come back as P0001 -> 400.
    const apiError = ApiError.fromSupabase(error, 'Could not sign in. Please try again.');
    if (apiError.status === 400) throw ApiError.unauthorized(apiError.message);
    throw apiError;
  }
  return issueSession((Array.isArray(data) ? data[0] : data) as Row | null);
}

export async function logout(auth: VerifiedAccessToken): Promise<void> {
  if (!auth.sid) return;
  const { error } = await supabaseAdmin.rpc('sign_out_activity_provider_session', {
    p_session_token: auth.sid,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not sign out.');
}

// ---------------------------------------------------------------------------
// Own listing & address
// ---------------------------------------------------------------------------

/** The provider's own listing, including paused (inactive) listings. */
export async function getOwnListing(auth: VerifiedAccessToken): Promise<ActivityListingDto | null> {
  const { data, error } = await supabaseAdmin
    .from('activity_provider_accounts')
    .select(PUBLIC_LISTING_COLUMNS)
    .eq('id', auth.sub)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load your activity listing.');
  return data ? mapActivityRow(data as unknown as Row) : null;
}

export async function getOwnAddress(auth: VerifiedAccessToken): Promise<ProviderAddressDto | null> {
  const { data, error } = await supabaseAdmin.rpc('fetch_activity_provider_address_for_session', {
    p_session_token: requireSid(auth),
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not load your saved address.');
  const row = (Array.isArray(data) ? data[0] : data) as Row | null;
  return row ? mapAddressRow(row) : null;
}

// ---------------------------------------------------------------------------
// Save profile & publish
// ---------------------------------------------------------------------------

const clampSeats = (n: number, fallback = 12) => Math.max(1, Math.min(200, Math.round(n || fallback)));

export async function saveProfileAndPublish(
  auth: VerifiedAccessToken,
  payload: SaveProfileBody
): Promise<ActivityListingDto> {
  const providerKey = auth.key || auth.sub;
  const totalSeats = clampSeats(payload.totalSeats);

  const slots: ActivitySlotDto[] = payload.availableSlots.map((s, idx) => ({
    id: s.id || `${providerKey}-slot-${idx + 1}`,
    label: s.label || `${s.days} · ${s.timeRange}`,
    days: s.days,
    timeRange: s.timeRange,
    seatCapacity: clampSeats(s.seatCapacity, totalSeats),
  }));

  const schedule = payload.schedule || slots.map((s) => s.label).join(' | ') || 'Schedule on request';

  const addr = {
    addressLine1: payload.addressLine1 || '',
    addressLine2: payload.addressLine2 || '',
    landmark: payload.landmark || '',
    area: payload.area,
    pincode: payload.pincode.replace(/\D/g, '').slice(0, 6),
    city: payload.city || 'Mumbai',
    state: payload.state || 'Maharashtra',
  };

  const fullAddress = [
    payload.addressLine1,
    payload.addressLine2,
    payload.landmark ? `Near ${payload.landmark}` : '',
    payload.area,
    payload.city,
    payload.state,
    payload.pincode ? `- ${payload.pincode}` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const { data, error } = await supabaseAdmin.rpc('update_activity_provider_account_and_listing', {
    p_session_token: requireSid(auth),
    p_owner_name: payload.ownerName,
    p_business_name: payload.businessName,
    p_section: payload.section,
    p_category: payload.category,
    p_category_name: payload.categoryName,
    p_offering_title: payload.offeringTitle,
    p_specialities: payload.specialities,
    p_address_line1: addr.addressLine1 || null,
    p_address_line2: addr.addressLine2 || null,
    p_landmark: addr.landmark || null,
    p_area: addr.area,
    p_pincode: addr.pincode,
    p_city: addr.city,
    p_state: addr.state,
    p_full_address: fullAddress || null,
    p_phone: payload.phone ?? null,
    p_phone_alt: payload.phoneAlt ?? null,
    p_website: payload.website ?? null,
    p_instagram: payload.instagram ?? null,
    p_age_min: payload.ageMin,
    p_age_max: payload.ageMax,
    p_price_min_inr: payload.priceMinInr,
    p_price_max_inr: payload.priceMaxInr,
    p_price_unit: payload.priceUnit,
    p_price_note: payload.priceNote ?? null,
    p_schedule: schedule,
    p_total_seats: totalSeats,
    p_available_slots: slots,
    p_booking_enabled: payload.bookingEnabled,
    p_trial_available: payload.trialAvailable,
    p_delivery_format: payload.deliveryFormat,
    p_is_active: payload.isActive,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not update your activity listing.');

  const row = (Array.isArray(data) ? data[0] : data) as Row | null;
  if (!row) throw ApiError.internal('Could not update your activity listing.');

  const feeStructures = payload.feeStructures.map((f, idx) => ({
    id: f.id || `fee-${Date.now().toString(36)}-${idx + 1}`,
    label: f.label,
    amountInr: f.amountInr,
    unit: f.unit,
  }));
  const { error: feeError } = await supabaseAdmin
    .from('activity_provider_accounts')
    .update({ fee_structures: feeStructures })
    .eq('id', auth.sub);
  if (feeError) throw ApiError.fromSupabase(feeError, 'Could not save your fee options.');

  return { ...mapActivityRow(row), fee_structures: feeStructures };
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

export async function listOwnBookings(auth: VerifiedAccessToken): Promise<ActivityBookingDto[]> {
  const { data, error } = await supabaseAdmin.rpc('fetch_activity_bookings_for_provider_session', {
    p_session_token: requireSid(auth),
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not load your activity bookings.');
  return ((data ?? []) as Row[]).map(mapBookingRow);
}

export async function updateBookingStatus(
  auth: VerifiedAccessToken,
  bookingKey: string,
  status: 'Confirmed' | 'Cancelled'
): Promise<{ bookingKey: string; status: 'Confirmed' | 'Cancelled' }> {
  const { data, error } = await supabaseAdmin.rpc('update_activity_booking_status_for_provider_session', {
    p_session_token: requireSid(auth),
    p_booking_key: bookingKey,
    p_status: status,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not update the booking status.');
  if (!data) throw ApiError.notFound('Booking not found for your activity listing.');
  return { bookingKey, status };
}
