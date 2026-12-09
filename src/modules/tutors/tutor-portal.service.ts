/**
 * Tutor portal: registration, login, sign-out, own listing, structured address and
 * the tutor's bookings. Session-scoped operations use the legacy SECURITY DEFINER
 * `*_for_session` RPCs with the raw DB session token carried in the JWT `sid` claim.
 */
import { signAccessToken } from '../../lib/jwt';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import type { VerifiedAccessToken } from '../../lib/jwt';
import { ApiError } from '../../utils/ApiError';
import { authorizeEmailVerification } from '../auth/otp.service';
import {
  inferSubjectDomainsFromSubjects,
  mapAddressRow,
  mapBookingRow,
  mapTutorRow,
  type TutorAddressDto,
  type TutorBookingDto,
  type TutorProfileDto,
} from './tutors.mappers';
import type {
  LoginTutorBody,
  RegisterTutorBody,
  TutorAddressBody,
  TutorProfileBody,
} from './tutors.schemas';

export interface TutorSessionDto {
  accountId: string;
  tutorKey: string;
  fullName: string;
  email: string;
  phone?: string;
  profileCompleted: boolean;
  /** Backend-issued JWT (the raw DB session token never leaves the backend). */
  sessionToken: string;
  expiresAt: string;
  source: 'supabase';
}

type Row = Record<string, unknown>;

function firstRow(data: unknown): Row | null {
  const row = Array.isArray(data) ? data[0] : data;
  return row && typeof row === 'object' ? (row as Row) : null;
}

function buildSession(row: Row, fallback: { email: string; fullName?: string; phone?: string }): TutorSessionDto {
  if (!row.account_id || !row.session_token || !row.tutor_key) {
    throw ApiError.internal('Tutor session could not be created.');
  }
  const accountId = String(row.account_id);
  const tutorKey = String(row.tutor_key);
  const email = String(row.email || fallback.email);
  const fullName = String(row.full_name || fallback.fullName || email.split('@')[0]);
  const { token, expiresAt } = signAccessToken({
    sub: accountId,
    role: 'tutor',
    email,
    name: fullName,
    sid: String(row.session_token),
    key: tutorKey,
  });
  return {
    accountId,
    tutorKey,
    fullName,
    email,
    phone: row.phone ? String(row.phone) : fallback.phone || undefined,
    profileCompleted: Boolean(row.profile_completed),
    sessionToken: token,
    expiresAt,
    source: 'supabase',
  };
}

function requireSid(auth: VerifiedAccessToken): string {
  if (!auth.sid) throw ApiError.tokenExpired();
  return auth.sid;
}

function requireKey(auth: VerifiedAccessToken): string {
  if (!auth.key) throw ApiError.tokenExpired();
  return auth.key;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export async function registerTutor(body: RegisterTutorBody): Promise<TutorSessionDto> {
  const consume = authorizeEmailVerification({
    email: body.email,
    accountType: 'tutor',
    verificationToken: body.otpVerificationToken,
    otpCode: body.otpCode,
  });

  const phone = body.phone?.trim() || undefined;
  const { data, error } = await supabaseAdmin.rpc('register_tutor_account', {
    p_full_name: body.fullName,
    p_email: body.email,
    p_phone: phone ?? null,
    p_raw_password: body.password,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not create tutor account.');
  const row = firstRow(data);
  if (!row) throw ApiError.internal('Could not create tutor account.');

  consume();
  return buildSession(row, { email: body.email, fullName: body.fullName, phone });
}

export async function loginTutor(body: LoginTutorBody): Promise<TutorSessionDto> {
  const { data, error } = await supabaseAdmin.rpc('verify_tutor_account_login', {
    p_email: body.email,
    p_raw_password: body.password,
  });
  if (error) throw ApiError.fromSupabase(error, 'Invalid tutor email or password.');
  const row = firstRow(data);
  if (!row) throw ApiError.badRequest('Invalid tutor email or password.');
  return buildSession(row, { email: body.email });
}

export async function signOutTutor(auth: VerifiedAccessToken): Promise<void> {
  const { error } = await supabaseAdmin.rpc('sign_out_tutor_session', {
    p_session_token: requireSid(auth),
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not sign out.');
}

// ---------------------------------------------------------------------------
// Profile (own listing in `public.tutors`)
// ---------------------------------------------------------------------------

export async function getOwnProfile(auth: VerifiedAccessToken): Promise<TutorProfileDto> {
  const tutorKey = requireKey(auth);
  const { data, error } = await supabaseAdmin
    .from('tutors')
    .select('*')
    .eq('tutor_key', tutorKey)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load your tutor listing.');
  if (!data) throw ApiError.notFound('Tutor listing not found.');
  return mapTutorRow(data, 'portal', tutorKey);
}

const roundOrNull = (v: number | null | undefined): number | null =>
  v !== null && v !== undefined && Number(v) >= 0 ? Math.max(0, Math.round(Number(v))) : null;

export async function saveOwnProfile(
  auth: VerifiedAccessToken,
  payload: TutorProfileBody
): Promise<TutorProfileDto> {
  const sid = requireSid(auth);
  const tutorKey = requireKey(auth);

  const cleanSubjects = Array.from(new Set(payload.subjects.map((s) => s.trim()).filter(Boolean)));
  const domains =
    payload.subjectDomains.length > 0 ? payload.subjectDomains : inferSubjectDomainsFromSubjects(cleanSubjects);

  const rates = payload.rates.map((r) => ({
    grade_label: r.gradeLabel.trim(),
    class_min: r.classMin,
    class_max: r.classMax,
    subjects: r.subjects,
    mode: r.mode || (payload.deliveryMode === 'Online' ? 'online' : 'tutor_place'),
    mode_label: r.modeLabel || payload.deliveryMode,
    fee_inr: Math.max(0, Math.round(r.feeInr || 0)),
    fee_unit: r.feeUnit || payload.feeUnit,
  }));

  const { data, error } = await supabaseAdmin.rpc('update_tutor_account_and_listing', {
    p_session_token: sid,
    p_full_name: payload.name,
    p_phone: payload.phone || null,
    p_headline: payload.headline,
    p_qualification: payload.qualification,
    p_experience_years: Math.max(0, Math.round(payload.experienceYears || 0)),
    p_levels: payload.levels,
    p_subjects: cleanSubjects,
    p_subject_domains: domains,
    p_nios_subject_codes: payload.niosSubjectCodes,
    p_languages: payload.languages,
    p_delivery_mode: payload.deliveryMode,
    p_offline_format: payload.offlineFormat || null,
    p_area: payload.area,
    p_pincode: payload.pincode,
    p_city: payload.city || 'Mumbai',
    p_travel_radius_km: roundOrNull(payload.travelRadiusKm),
    p_fee_unit: payload.feeUnit,
    p_fee_min_inr: roundOrNull(payload.feeMinInr),
    p_fee_max_inr: roundOrNull(payload.feeMaxInr),
    p_hourly_fee_online_inr: Math.max(0, Math.round(payload.hourlyFeeOnlineInr || 0)),
    p_hourly_fee_offline_inr: roundOrNull(payload.hourlyFeeOfflineInr),
    p_monthly_pack_8_sessions_inr: Math.max(0, Math.round(payload.monthlyPack8SessionsInr || 0)),
    p_rates: rates,
    p_bio: payload.bio,
    p_tma_support: payload.tmaSupport,
    p_timing_buckets: payload.timingBuckets,
    p_available_slots: payload.availableSlots,
    p_is_active: payload.isActive,
    p_monthly_fee_online_inr: roundOrNull(payload.monthlyFeeOnlineInr),
    p_monthly_fee_offline_inr: roundOrNull(payload.monthlyFeeOfflineInr),
    p_trial_session_fee_inr: roundOrNull(payload.trialSessionFeeInr),
    p_weekly_recurring_fee_inr: roundOrNull(payload.weeklyRecurringFeeInr),
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not update tutor profile.');
  const row = firstRow(data);
  if (!row) throw ApiError.internal('Could not update tutor profile.');

  // Keep the structured address on `tutor_accounts` in sync (best-effort, as in the original
  // flow: the public listing is already published at this point).
  await saveOwnAddress(auth, {
    addressLine1: payload.addressLine1 || '',
    addressLine2: payload.addressLine2 || '',
    landmark: payload.landmark || '',
    area: payload.area,
    pincode: payload.pincode.replace(/\D/g, '').slice(0, 6),
    city: payload.city || 'Mumbai',
    state: payload.state || 'Maharashtra',
  }).catch((err: unknown) => {
    logger.warn({ err, tutorKey }, 'tutor profile saved but structured address sync failed');
  });

  return mapTutorRow(row, 'portal', tutorKey);
}

// ---------------------------------------------------------------------------
// Structured address (`tutor_accounts` address columns)
// ---------------------------------------------------------------------------

export async function getOwnAddress(auth: VerifiedAccessToken): Promise<TutorAddressDto | null> {
  const { data, error } = await supabaseAdmin.rpc('fetch_tutor_address_for_session', {
    p_session_token: requireSid(auth),
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not load your address.');
  const row = firstRow(data);
  return row ? mapAddressRow(row) : null;
}

export async function saveOwnAddress(auth: VerifiedAccessToken, address: TutorAddressBody): Promise<TutorAddressDto> {
  const clean: TutorAddressDto = {
    addressLine1: address.addressLine1,
    addressLine2: address.addressLine2,
    landmark: address.landmark,
    area: address.area,
    pincode: address.pincode,
    city: address.city || 'Mumbai',
    state: address.state || 'Maharashtra',
  };
  const { error } = await supabaseAdmin.rpc('save_tutor_address_for_session', {
    p_session_token: requireSid(auth),
    p_address_line1: clean.addressLine1 || null,
    p_address_line2: clean.addressLine2 || null,
    p_landmark: clean.landmark || null,
    p_area: clean.area || null,
    p_pincode: clean.pincode || null,
    p_city: clean.city,
    p_state: clean.state,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not save your address.');
  return clean;
}

// ---------------------------------------------------------------------------
// Tutor's bookings
// ---------------------------------------------------------------------------

export async function listOwnBookings(auth: VerifiedAccessToken): Promise<TutorBookingDto[]> {
  const { data, error } = await supabaseAdmin.rpc('fetch_tutor_bookings_for_session', {
    p_session_token: requireSid(auth),
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not load your bookings.');
  const rows = Array.isArray(data) ? (data as Row[]) : [];
  return rows.map((row) =>
    mapBookingRow(row, { kidName: 'Student', tutorId: auth.key, tutorName: auth.name })
  );
}

export async function updateOwnBookingStatus(
  auth: VerifiedAccessToken,
  bookingKey: string,
  status: 'Confirmed' | 'Cancelled'
): Promise<{ bookingKey: string; status: 'Confirmed' | 'Cancelled' }> {
  const { data, error } = await supabaseAdmin.rpc('update_tutor_booking_status_for_session', {
    p_session_token: requireSid(auth),
    p_booking_key: bookingKey,
    p_status: status,
  });
  if (error) throw ApiError.fromSupabase(error, 'Could not update booking status.');
  if (!data) throw ApiError.notFound('Booking not found.');
  return { bookingKey, status };
}
