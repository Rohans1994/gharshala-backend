/**
 * DB row -> API DTO mappers for the tutors domain. Output shapes match the UI types
 * (`TutorProfile`, `TutorBookingRecord`, `TutorDashboardBooking`, `TutorVerificationDocument`,
 * `TutorStructuredAddress`). Ported from the original browser data layer.
 */
import { env } from '../../config/env';
import { STAGE_CODES, TIMING_BUCKETS, type DocumentCategory } from './tutors.schemas';

type Row = Record<string, unknown>;
type StageCode = (typeof STAGE_CODES)[number];
type TimingBucket = (typeof TIMING_BUCKETS)[number];
type DeliveryMode = 'Online' | 'Offline' | 'Online & Offline';
type BookingMode = 'Online' | 'Offline';
type FeeUnit = 'per_month' | 'per_hour';

export interface TutorSlotDto {
  id: string;
  label: string;
  bucket: TimingBucket;
  days: string;
  timeRange: string;
  supportedModes: BookingMode[];
}

export interface TutorRateTierDto {
  gradeLabel: string;
  classMin: number | null;
  classMax: number | null;
  subjects: string[];
  mode: string;
  modeLabel: string;
  feeInr: number;
  feeUnit: FeeUnit;
}

export interface TutorProfileDto {
  id: string;
  name: string;
  headline: string;
  qualification: string;
  experienceYears: number;
  levels: StageCode[];
  subjects: string[];
  subjectDomains: string[];
  niosSubjectCodes: string[];
  languages: string[];
  deliveryMode: DeliveryMode;
  offlineFormat?: string;
  area: string;
  pincode: string;
  city: string;
  travelRadiusKm?: number;
  hourlyFeeOnlineInr: number;
  hourlyFeeOfflineInr?: number;
  monthlyPack8SessionsInr: number;
  monthlyFeeOnlineInr: number | null;
  monthlyFeeOfflineInr: number | null;
  trialSessionFeeInr: number | null;
  weeklyRecurringFeeInr: number | null;
  feeMinInr: number | null;
  feeMaxInr: number | null;
  feeUnit: FeeUnit;
  classMin?: number | null;
  classMax?: number | null;
  rates: TutorRateTierDto[];
  profileUrl?: string;
  verifiedOnSource: boolean;
  adminVerifiedCredentials: boolean;
  featuredOnSource?: boolean;
  source?: string;
  bio: string;
  tmaSupport: boolean;
  timingBuckets: TimingBucket[];
  availableSlots: TutorSlotDto[];
  rating: number;
  completedSessionsCount: number;
}

export interface TutorBookingDto {
  id: string;
  kidId: string;
  kidName: string;
  parentId?: string;
  parentName?: string;
  parentEmail?: string;
  parentPhone?: string;
  tutorId: string;
  tutorName: string;
  tutorHeadline: string;
  levelCode: StageCode;
  subjectLabel: string;
  mode: BookingMode;
  timingSlotLabel: string;
  plan: string;
  locationNote: string;
  parentNotes?: string;
  feeEstimateInr: number;
  status: 'Confirmed' | 'Cancelled';
  startDate?: string;
  endDate?: string;
  createdAt: string;
}

export interface TutorVerificationDocumentDto {
  id: string;
  tutorAccountId: string;
  tutorKey: string;
  documentCategory: DocumentCategory;
  documentType: string;
  bucketId: string;
  storageObjectId: string | null;
  storagePath: string;
  originalFileName: string;
  mimeType: string;
  fileSizeBytes: number;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  adminNotes: string | null;
  uploadedAt: string;
  verifiedAt: string | null;
  persistedToSupabase: true;
}

export interface TutorAddressDto {
  addressLine1: string;
  addressLine2: string;
  landmark: string;
  area: string;
  pincode: string;
  city: string;
  state: string;
}

// ---------------------------------------------------------------------------
// Normalisers (ported verbatim from the original data layer)
// ---------------------------------------------------------------------------

function normalizeStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/[,;|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeDeliveryMode(raw: unknown): DeliveryMode {
  const s = String(raw || '').toLowerCase();
  if (s.includes('both') || (s.includes('online') && s.includes('offline')) || s.includes('hybrid')) {
    return 'Online & Offline';
  }
  if (s.includes('offline') || s.includes('in-person') || s.includes('home')) return 'Offline';
  return 'Online';
}

export function inferSubjectDomainsFromSubjects(subjects: string[]): string[] {
  const set = new Set<string>();
  for (const subj of subjects) {
    const s = subj.toLowerCase();
    if (/math|algebra|geometry|vedic|calculus|arithmetic|trigonometry/.test(s)) set.add('Mathematics');
    if (/science|physics|chem|bio|evs|environmental/.test(s)) set.add('Science & EVS');
    if (/english|phonics|grammar|literature|writing|reading/.test(s)) set.add('English');
    if (/social|history|geography|civics|political/.test(s)) set.add('Social Science');
    if (/hindi|marathi/.test(s)) set.add('Hindi & Marathi');
    if (/computer|coding|python|data entry|it|scratch|digital/.test(s)) set.add('Computer & Data Entry');
    if (/econ|business|commerce|account/.test(s)) set.add('Economics & Business');
    if (/sanskrit|ikt|veda|vijnana|yoga/.test(s)) set.add('Sanskrit, IKT & Yoga');
  }
  if (set.size === 0) set.add('Mathematics');
  return Array.from(set);
}

function normalizeTimingBuckets(raw: unknown): TimingBucket[] {
  const matched = normalizeStringList(raw)
    .map((item) => TIMING_BUCKETS.find((v) => v.toLowerCase() === item.toLowerCase()))
    .filter((v): v is TimingBucket => Boolean(v));
  return matched.length > 0 ? Array.from(new Set(matched)) : ['Morning', 'Evening', 'Weekend'];
}

function modesFor(deliveryMode: DeliveryMode): BookingMode[] {
  return deliveryMode === 'Online & Offline'
    ? ['Online', 'Offline']
    : deliveryMode === 'Offline'
      ? ['Offline']
      : ['Online'];
}

function buildFallbackSlots(tutorKey: string, buckets: TimingBucket[], deliveryMode: DeliveryMode): TutorSlotDto[] {
  const templates: Record<TimingBucket, { days: string; timeRange: string }> = {
    Morning: { days: 'Mon, Wed, Fri', timeRange: '08:30 – 09:30 AM' },
    Afternoon: { days: 'Tue, Thu', timeRange: '02:30 – 03:30 PM' },
    Evening: { days: 'Mon, Wed, Fri', timeRange: '05:30 – 06:30 PM' },
    Weekend: { days: 'Sat, Sun', timeRange: '10:00 – 11:30 AM' },
  };
  const modes = modesFor(deliveryMode);
  return buckets.map((bucket, idx) => {
    const tpl = templates[bucket];
    return {
      id: `${tutorKey}-slot-${idx + 1}`,
      label: `${tpl.days} · ${tpl.timeRange}`,
      bucket,
      days: tpl.days,
      timeRange: tpl.timeRange,
      supportedModes: modes,
    };
  });
}

function normalizeSlots(
  rawSlots: unknown,
  tutorKey: string,
  buckets: TimingBucket[],
  deliveryMode: DeliveryMode
): TutorSlotDto[] {
  const defaultModes = modesFor(deliveryMode);
  let parsedArray: unknown[] = [];
  if (Array.isArray(rawSlots)) {
    parsedArray = rawSlots;
  } else if (typeof rawSlots === 'string' && rawSlots.trim().startsWith('[')) {
    try {
      const json: unknown = JSON.parse(rawSlots);
      if (Array.isArray(json)) parsedArray = json;
    } catch {
      parsedArray = [];
    }
  }

  const normalized: TutorSlotDto[] = [];
  parsedArray.forEach((entry, idx) => {
    if (typeof entry === 'string' && entry.trim()) {
      const parts = entry.split(/[·|-]/).map((s) => s.trim());
      normalized.push({
        id: `${tutorKey}-slot-${idx + 1}`,
        label: entry.trim(),
        bucket: buckets[idx % buckets.length] || 'Evening',
        days: parts[0] || 'Mon, Wed',
        timeRange: parts.slice(1).join(' – ') || '05:00 – 06:00 PM',
        supportedModes: defaultModes,
      });
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Row;
      const days = String(obj.days || obj.day || 'Mon, Wed').trim();
      const timeRange = String(
        obj.timeRange || obj.time_range || obj.timing || obj.time || '05:00 – 06:00 PM'
      ).trim();
      const label = String(obj.label || `${days} · ${timeRange}`).trim();
      const rawModes = normalizeStringList(obj.supportedModes || obj.supported_modes);
      const supportedModes: BookingMode[] = rawModes.length
        ? (rawModes
            .map((m) => (m.toLowerCase().includes('off') ? 'Offline' : 'Online'))
            .filter((v, i, arr) => arr.indexOf(v) === i) as BookingMode[])
        : defaultModes;
      const rawBucket = String(obj.bucket || '').toLowerCase();
      const bucket: TimingBucket =
        rawBucket === 'morning'
          ? 'Morning'
          : rawBucket === 'afternoon'
            ? 'Afternoon'
            : rawBucket === 'weekend'
              ? 'Weekend'
              : 'Evening';
      normalized.push({
        id: String(obj.id || `${tutorKey}-slot-${idx + 1}`),
        label,
        bucket,
        days,
        timeRange,
        supportedModes,
      });
    }
  });

  return normalized.length > 0 ? normalized : buildFallbackSlots(tutorKey, buckets, deliveryMode);
}

const isSet = (v: unknown) => v !== null && v !== undefined;
const nonNegativeOrNull = (v: unknown): number | null => (isSet(v) && Number(v) >= 0 ? Number(v) : null);
const optionalFee = (v: unknown): number | null =>
  isSet(v) && v !== '' && Number(v) >= 0 ? Math.round(Number(v)) : null;
const nullableInt = (v: unknown): number | null => (isSet(v) ? Number(v) : null);

function mapRates(raw: unknown): TutorRateTierDto[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Row => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      gradeLabel: String(r.grade_label || r.gradeLabel || ''),
      classMin: nullableInt(r.class_min),
      classMax: nullableInt(r.class_max),
      subjects: normalizeStringList(r.subjects),
      mode: String(r.mode || ''),
      modeLabel: String(r.mode_label || r.modeLabel || ''),
      feeInr: Number(r.fee_inr ?? r.feeInr ?? 0) || 0,
      feeUnit: r.fee_unit === 'per_hour' ? 'per_hour' : 'per_month',
    }));
}

/**
 * Maps a `public.tutors` row to the UI `TutorProfile`.
 *
 * `variant` preserves the two slightly different defaults of the original code:
 *   - 'directory' : parent-facing directory listing (`fetchTutorsDirectory`)
 *   - 'portal'    : tutor's own listing (`fetchTutorProfileByKey` / save result)
 */
export function mapTutorRow(row: Row, variant: 'directory' | 'portal', fallbackKey = 'tutor'): TutorProfileDto {
  const isDirectory = variant === 'directory';
  const tutorKey = String(row.tutor_key || row.id || fallbackKey);
  const rawSubjects = normalizeStringList(row.subjects);
  const rawDomains = normalizeStringList(row.subject_domains);
  const subjectDomains = rawDomains.length > 0 ? rawDomains : inferSubjectDomainsFromSubjects(rawSubjects);
  const subjects = rawSubjects.length > 0 ? rawSubjects : subjectDomains;

  const rawLevels = normalizeStringList(row.levels).filter((lvl): lvl is StageCode =>
    (STAGE_CODES as readonly string[]).includes(lvl)
  );
  const levels: StageCode[] =
    rawLevels.length > 0
      ? rawLevels
      : isDirectory
        ? ['LEVEL_B', 'LEVEL_C', 'SECONDARY_10']
        : ['LEVEL_B', 'LEVEL_C'];

  const deliveryMode = normalizeDeliveryMode(row.delivery_mode ?? row.mode);
  const timingBuckets = normalizeTimingBuckets(row.timing_buckets);
  const availableSlots = normalizeSlots(row.available_slots, tutorKey, timingBuckets, deliveryMode);

  const feeUnit: FeeUnit = isDirectory
    ? row.fee_unit === 'per_month' || row.fee_min_inr !== undefined
      ? 'per_month'
      : 'per_hour'
    : row.fee_unit === 'per_hour'
      ? 'per_hour'
      : 'per_month';
  const feeMinInr = nonNegativeOrNull(row.fee_min_inr);
  const feeMaxInr = nonNegativeOrNull(row.fee_max_inr) ?? feeMinInr;

  const hourlyOnline = isDirectory
    ? Number(row.hourly_fee_online_inr ?? row.cost_online ?? row.hourly_fee ?? row.cost ?? 0) || 0
    : Number(row.hourly_fee_online_inr ?? 0) || 0;
  const hourlyOfflineRaw = isDirectory ? (row.hourly_fee_offline_inr ?? row.cost_offline) : row.hourly_fee_offline_inr;
  const hourlyOffline = isSet(hourlyOfflineRaw) && Number(hourlyOfflineRaw) > 0 ? Number(hourlyOfflineRaw) : undefined;
  const monthlyPack =
    Number(row.monthly_pack_8_sessions_inr) > 0
      ? Number(row.monthly_pack_8_sessions_inr)
      : feeMinInr && feeMinInr > 0
        ? feeMinInr
        : hourlyOnline > 0
          ? Math.round(hourlyOnline * 8 * 0.92)
          : 0;

  const languages = normalizeStringList(row.languages);
  const rawProfileUrl = typeof row.profile_url === 'string' ? row.profile_url.trim() : '';

  const profile: TutorProfileDto = {
    id: tutorKey,
    name: String(row.name || 'NIOS Tutor'),
    headline: String(row.headline || (isDirectory ? `${subjects.slice(0, 2).join(' & ')} Tutor` : '')),
    qualification: String(row.qualification || (isDirectory ? 'Verified NIOS Homeschool Mentor' : '')),
    experienceYears: Math.max(0, Number(row.experience_years ?? (isDirectory ? row.experience : 0) ?? 0) || 0),
    levels,
    subjects,
    subjectDomains,
    niosSubjectCodes: normalizeStringList(row.nios_subject_codes),
    languages: languages.length > 0 ? languages : ['English', 'Hindi'],
    deliveryMode,
    offlineFormat: row.offline_format ? String(row.offline_format) : undefined,
    area: String(row.area || (isDirectory ? row.location : '') || 'Mumbai'),
    pincode: String(row.pincode || ''),
    city: String(row.city || 'Mumbai'),
    travelRadiusKm: isSet(row.travel_radius_km) ? Number(row.travel_radius_km) : undefined,
    hourlyFeeOnlineInr: hourlyOnline,
    hourlyFeeOfflineInr: hourlyOffline,
    monthlyPack8SessionsInr: monthlyPack,
    monthlyFeeOnlineInr: optionalFee(row.monthly_fee_online_inr),
    monthlyFeeOfflineInr: optionalFee(row.monthly_fee_offline_inr),
    trialSessionFeeInr: optionalFee(row.trial_session_fee_inr),
    weeklyRecurringFeeInr: optionalFee(row.weekly_recurring_fee_inr),
    feeMinInr,
    feeMaxInr,
    feeUnit,
    rates: mapRates(row.rates),
    verifiedOnSource: Boolean(row.verified_on_source),
    adminVerifiedCredentials: Boolean(row.admin_verified_credentials),
    source: row.source ? String(row.source) : isDirectory ? undefined : 'GharShalaHub Tutor Portal',
    bio: String(row.bio || ''),
    tmaSupport: Boolean(row.tma_support),
    timingBuckets,
    availableSlots,
    rating: Number(row.rating) || 4.8,
    completedSessionsCount: Number(row.completed_sessions_count) || 0,
  };

  if (isDirectory) {
    profile.classMin = nullableInt(row.class_min);
    profile.classMax = nullableInt(row.class_max);
    profile.profileUrl = /^https:\/\/[a-zA-Z0-9.-]+/.test(rawProfileUrl) ? rawProfileUrl : undefined;
    profile.featuredOnSource = Boolean(row.featured_on_source);
  }
  return profile;
}

export function normalizeIsoDateOnly(value: unknown): string | undefined {
  if (!value) return undefined;
  const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : undefined;
}

/** Maps a `tutor_bookings` row (or `fetch_tutor_bookings_for_session` row) to a booking DTO. */
export function mapBookingRow(
  row: Row,
  defaults: { kidName?: string; tutorId?: string; tutorName?: string } = {}
): TutorBookingDto {
  const level = String(row.level_code || '');
  return {
    id: String(row.booking_key || row.id),
    kidId: String(row.kid_id || ''),
    kidName: String(row.kid_name || defaults.kidName || 'Your Child'),
    parentId: row.parent_id ? String(row.parent_id) : undefined,
    parentName: row.parent_name ? String(row.parent_name) : undefined,
    parentEmail: row.parent_email ? String(row.parent_email) : undefined,
    parentPhone: row.parent_phone ? String(row.parent_phone) : undefined,
    tutorId: String(row.tutor_id || defaults.tutorId || ''),
    tutorName: String(row.tutor_name || defaults.tutorName || ''),
    tutorHeadline: String(row.tutor_headline || ''),
    levelCode: (STAGE_CODES as readonly string[]).includes(level) ? (level as StageCode) : 'LEVEL_C',
    subjectLabel: String(row.subject_label || ''),
    mode: row.mode === 'Offline' ? 'Offline' : 'Online',
    timingSlotLabel: String(row.timing_slot_label || ''),
    plan: String(row.plan || 'Trial Session (60 min)'),
    locationNote: String(row.location_note || ''),
    parentNotes: row.parent_notes ? String(row.parent_notes) : undefined,
    feeEstimateInr: Number(row.fee_estimate_inr) || 0,
    status: row.status === 'Cancelled' ? 'Cancelled' : 'Confirmed',
    startDate: normalizeIsoDateOnly(row.start_date),
    endDate: normalizeIsoDateOnly(row.end_date),
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

export function mapVerificationDocRow(row: Row): TutorVerificationDocumentDto {
  const rawStatus = String(row.verification_status || 'pending');
  return {
    id: String(row.id),
    tutorAccountId: String(row.tutor_account_id || ''),
    tutorKey: String(row.tutor_key || ''),
    documentCategory: row.document_category === 'id_proof' ? 'id_proof' : 'degree_certificate',
    documentType: String(row.document_type || ''),
    bucketId: String(row.bucket_id || env.SUPABASE_TUTOR_DOCS_BUCKET),
    storageObjectId: row.storage_object_id ? String(row.storage_object_id) : null,
    storagePath: String(row.storage_path || ''),
    originalFileName: String(row.original_file_name || 'document'),
    mimeType: String(row.mime_type || 'application/pdf'),
    fileSizeBytes: Number(row.file_size_bytes) || 0,
    verificationStatus: rawStatus === 'verified' || rawStatus === 'rejected' ? rawStatus : 'pending',
    adminNotes: row.admin_notes ? String(row.admin_notes) : null,
    uploadedAt: String(row.uploaded_at || new Date().toISOString()),
    verifiedAt: row.verified_at ? String(row.verified_at) : null,
    persistedToSupabase: true,
  };
}

export function mapAddressRow(row: Row): TutorAddressDto {
  return {
    addressLine1: String(row.address_line1 || ''),
    addressLine2: String(row.address_line2 || ''),
    landmark: String(row.landmark || ''),
    area: String(row.area || ''),
    pincode: String(row.pincode || ''),
    city: String(row.city || ''),
    state: String(row.state || ''),
  };
}
