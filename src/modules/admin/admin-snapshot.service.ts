/**
 * Admin dashboard snapshot aggregation.
 *
 * Loads every Parent (+ kids, guardians, timetables, booking counts), Tutor (full outer join of
 * `tutor_accounts` and `tutors` on `tutor_key`, + verification documents, booking counts),
 * Activity Provider (+ booking counts) and active Admin Notification (+ read counts) using the
 * service role, then joins them in memory. Ported from the old server's `/api/admin/snapshot`.
 *
 * Secrets (password hashes, session hashes) are never copied into the DTOs.
 */
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';

type Row = Record<string, unknown>;

const PAGE_SIZE = 1000;
const MAX_ROWS_PER_TABLE = 10_000;

/** Fetches all rows of a table in pages (bypasses PostgREST's 1000-row cap, bounded at 10k). */
async function fetchAllRows(table: string, orderCol?: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; from < MAX_ROWS_PER_TABLE; from += PAGE_SIZE) {
    let query = supabaseAdmin.from(table).select('*').range(from, from + PAGE_SIZE - 1);
    if (orderCol) query = query.order(orderCol, { ascending: false });
    const { data, error } = await query;
    if (error) throw ApiError.fromSupabase(error, `Failed to load admin console data (${table}).`);
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...(data as Row[]));
    if (data.length < PAGE_SIZE) return rows;
  }
  if (rows.length >= MAX_ROWS_PER_TABLE) {
    logger.warn({ table, limit: MAX_ROWS_PER_TABLE }, 'admin snapshot: table truncated at row limit');
  }
  return rows;
}

/**
 * Like fetchAllRows, but returns [] (and logs a warning) when the table does not exist yet because a
 * migration has not been applied, so one missing document table cannot take down the whole console.
 */
async function fetchAllRowsIfTableExists(table: string, orderCol?: string): Promise<Row[]> {
  try {
    return await fetchAllRows(table, orderCol);
  } catch (err) {
    const code = (err as { cause?: { code?: string } })?.cause?.code;
    if (code === '42P01' || code === 'PGRST205') {
      logger.warn({ table }, 'admin snapshot: table missing (apply pending migrations); showing none');
      return [];
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------

function toStringArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v ?? '').trim()).filter(Boolean);
    } catch {
      return val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function toOptionalNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const str = (val: unknown): string | undefined =>
  val === null || val === undefined || val === '' ? undefined : String(val);
const strOrNull = (val: unknown): string | null => str(val) ?? null;

function increment(map: Map<string, number>, key: string) {
  if (key) map.set(key, (map.get(key) ?? 0) + 1);
}

function pushTo<T>(map: Map<string, T[]>, key: string, item: T) {
  const list = map.get(key);
  if (list) list.push(item);
  else map.set(key, [item]);
}

// ---------------------------------------------------------------------------
// DTO mappers
// ---------------------------------------------------------------------------

function mapKid(k: Row) {
  return {
    id: String(k.id),
    name: String(k.name ?? ''),
    ageYears: Number(k.age_years ?? 8),
    dateOfBirth: k.date_of_birth ? String(k.date_of_birth) : '',
    currentClassLevel: String(k.current_class_level ?? ''),
    startingPathway: String(k.starting_pathway || 'direct_start'),
    targetNiosYear: Number(k.target_nios_year ?? 2033),
    desiredActivities: toStringArray(k.desired_activities),
    pincode: str(k.pincode),
    neighbourhood: str(k.neighbourhood),
    city: str(k.city),
    state: str(k.state),
  };
}

function mapGuardian(g: Row) {
  return {
    id: String(g.id),
    kidId: str(g.kid_id),
    memberSlot: String(g.member_slot ?? ''),
    name: String(g.name ?? ''),
    roleType: String(g.role_type ?? ''),
    isParent: Boolean(g.is_parent),
    isRelative: Boolean(g.is_relative),
    isGuardian: Boolean(g.is_guardian),
    enabled: g.enabled !== false,
    jobType: str(g.job_type),
    days: Array.isArray(g.days) ? g.days.join(', ') : str(g.days),
    startTime: str(g.start_time),
    endTime: str(g.end_time),
    commuteMinutes: toOptionalNumber(g.commute_minutes) ?? undefined,
    subjectsSupported: toStringArray(g.subjects_supported),
  };
}

function mapTimetable(tt: Row) {
  return {
    id: String(tt.id),
    kidId: str(tt.kid_id),
    obeStageCode: String(tt.obe_stage_code || 'LEVEL_B'),
    ageBand: str(tt.age_band),
    readinessScore: Number(tt.readiness_score ?? 0),
    deliveryModel: str(tt.delivery_model),
    oneLineSummary: str(tt.one_line_summary),
    updatedAt: str(tt.updated_at),
  };
}

function mapVerificationDoc(d: Row) {
  return {
    id: String(d.id),
    documentKind: String(d.document_category ?? ''),
    documentSubtype: strOrNull(d.document_type),
    storageBucket: String(d.bucket_id || 'tutor-verification-docs'),
    storagePath: String(d.storage_path ?? ''),
    fileName: String(d.original_file_name || 'document'),
    mimeType: String(d.mime_type || 'application/octet-stream'),
    fileSizeBytes: Number(d.file_size_bytes ?? 0),
    verificationStatus: String(d.verification_status || 'pending'),
    reviewerNotes: strOrNull(d.admin_notes),
    reviewedAt: strOrNull(d.verified_at),
    uploadedAt: strOrNull(d.uploaded_at),
  };
}

type VerificationDocDto = ReturnType<typeof mapVerificationDoc>;

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export async function buildAdminDashboardSnapshot() {
  const [
    usersRows,
    kidsRows,
    guardianRows,
    timetableRows,
    tutorAccountRows,
    tutorRows,
    tutorDocRows,
    tutorBookingRows,
    providerRows,
    providerDocRows,
    activityBookingRows,
    notifRows,
    notifReadRows,
    parentDocRows,
  ] = await Promise.all([
    fetchAllRows('users', 'created_at'),
    fetchAllRows('kids', 'created_at'),
    fetchAllRows('guardian', 'created_at'),
    fetchAllRows('timetable', 'updated_at'),
    fetchAllRows('tutor_accounts', 'created_at'),
    fetchAllRows('tutors', 'created_at'),
    fetchAllRowsIfTableExists('tutor_verification_documents', 'uploaded_at'),
    fetchAllRows('tutor_bookings', 'created_at'),
    fetchAllRows('activity_provider_accounts', 'created_at'),
    fetchAllRowsIfTableExists('activity_provider_verification_documents', 'uploaded_at'),
    fetchAllRows('activity_bookings', 'created_at'),
    fetchAllRows('admin_notifications', 'created_at'),
    fetchAllRows('admin_notification_reads'),
    fetchAllRowsIfTableExists('parent_verification_documents', 'uploaded_at'),
  ]);

  const docsByParentId = new Map<string, VerificationDocDto[]>();
  for (const d of parentDocRows) {
    pushTo(docsByParentId, String(d.parent_id ?? ''), mapVerificationDoc(d));
  }

  // --- Parents: index kids, guardians and timetables by parent_id ------------------------
  const kidsByParent = new Map<string, ReturnType<typeof mapKid>[]>();
  const kidToParent = new Map<string, string>();
  for (const k of kidsRows) {
    const pid = String(k.parent_id ?? '');
    if (!pid) continue;
    kidToParent.set(String(k.id), pid);
    pushTo(kidsByParent, pid, mapKid(k));
  }

  const guardiansByParent = new Map<string, ReturnType<typeof mapGuardian>[]>();
  for (const g of guardianRows) {
    const pid = String(g.parent_id ?? '');
    if (pid) pushTo(guardiansByParent, pid, mapGuardian(g));
  }

  const timetablesByParent = new Map<string, ReturnType<typeof mapTimetable>[]>();
  for (const tt of timetableRows) {
    const pid = String(tt.parent_id ?? '');
    if (pid) pushTo(timetablesByParent, pid, mapTimetable(tt));
  }

  // --- Booking counters ------------------------------------------------------------------
  const tutorBookingsByParentId = new Map<string, number>();
  const tutorBookingsByTutorKey = new Map<string, number>();
  for (const tb of tutorBookingRows) {
    const parentId = tb.parent_id ? String(tb.parent_id) : kidToParent.get(String(tb.kid_id ?? '')) || '';
    increment(tutorBookingsByParentId, parentId);
    increment(tutorBookingsByTutorKey, String(tb.tutor_id ?? '').trim());
  }

  const activityBookingsByParentId = new Map<string, number>();
  const activityBookingsByParentEmail = new Map<string, number>();
  const activityBookingsByProviderId = new Map<string, number>();
  const activityBookingsByProviderKey = new Map<string, number>();
  for (const ab of activityBookingRows) {
    if (ab.parent_id) {
      increment(activityBookingsByParentId, String(ab.parent_id));
    } else if (ab.parent_email) {
      increment(activityBookingsByParentEmail, String(ab.parent_email).trim().toLowerCase());
    }
    if (ab.provider_account_id) increment(activityBookingsByProviderId, String(ab.provider_account_id));
    if (ab.provider_key) increment(activityBookingsByProviderKey, String(ab.provider_key));
  }

  const parents = usersRows.map((u) => {
    const uid = String(u.id);
    const lowerEmail = String(u.email ?? '').trim().toLowerCase();
    return {
      id: uid,
      fullName: String(u.full_name || 'Parent'),
      email: String(u.email ?? ''),
      phone: str(u.phone),
      addressLine: str(u.address_line),
      pincode: str(u.pincode),
      neighbourhood: str(u.neighbourhood),
      city: str(u.city) ?? 'Mumbai',
      state: str(u.state) ?? 'Maharashtra',
      preferredLanguage: str(u.preferred_language) ?? 'en',
      isBlocked: Boolean(u.is_blocked),
      blockedReason: strOrNull(u.blocked_reason),
      blockedAt: strOrNull(u.blocked_at),
      deletedAt: strOrNull(u.deleted_at),
      createdAt: str(u.created_at),
      verificationStatus: str(u.verification_status) ?? 'unverified',
      verificationNotes: strOrNull(u.verification_notes),
      adminVerifiedAt: strOrNull(u.admin_verified_at),
      verificationDocuments: docsByParentId.get(uid) ?? [],
      kids: kidsByParent.get(uid) ?? [],
      guardians: guardiansByParent.get(uid) ?? [],
      timetables: timetablesByParent.get(uid) ?? [],
      tutorBookingsCount: tutorBookingsByParentId.get(uid) ?? 0,
      activityBookingsCount:
        (activityBookingsByParentId.get(uid) ?? 0) +
        (lowerEmail ? (activityBookingsByParentEmail.get(lowerEmail) ?? 0) : 0),
    };
  });

  // --- Tutors: verification docs indexed by account id and tutor key ---------------------
  const docsByAccountId = new Map<string, VerificationDocDto[]>();
  const docsByTutorKey = new Map<string, VerificationDocDto[]>();
  for (const d of tutorDocRows) {
    const mapped = mapVerificationDoc(d);
    if (d.tutor_account_id) pushTo(docsByAccountId, String(d.tutor_account_id), mapped);
    if (d.tutor_key) pushTo(docsByTutorKey, String(d.tutor_key), mapped);
  }

  // Full outer join of `tutor_accounts` and `tutors` on `tutor_key`.
  const tutorsByKey = new Map<string, Row>();
  for (const t of tutorRows) tutorsByKey.set(String(t.tutor_key || t.id), t);
  const tutorAccountsByKey = new Map<string, Row>();
  for (const ta of tutorAccountRows) tutorAccountsByKey.set(String(ta.tutor_key || ta.id), ta);

  const allTutorKeys = new Set<string>([...tutorAccountsByKey.keys(), ...tutorsByKey.keys()]);

  const tutors = Array.from(allTutorKeys)
    .map((key) => {
      const ta = tutorAccountsByKey.get(key) ?? null;
      const t = tutorsByKey.get(key) ?? null;
      const accountId = ta ? String(ta.id) : null;

      const docMap = new Map<string, VerificationDocDto>();
      for (const d of accountId ? (docsByAccountId.get(accountId) ?? []) : []) docMap.set(d.id, d);
      for (const d of docsByTutorKey.get(key) ?? []) docMap.set(d.id, d);

      const adminVerified = Boolean(t?.admin_verified_credentials);
      return {
        id: accountId || String(t?.id || key),
        accountId,
        tutorRowId: t ? String(t.id) : null,
        tutorKey: key,
        hasPortalAccount: Boolean(ta),
        fullName: String(ta?.full_name || t?.name || 'NIOS Tutor'),
        email: strOrNull(ta?.email),
        phone: strOrNull(ta?.phone),
        headline: strOrNull(t?.headline),
        qualification: strOrNull(t?.qualification),
        experienceYears: Number(t?.experience_years ?? 0),
        levels: toStringArray(t?.levels),
        subjects: toStringArray(t?.subjects),
        deliveryMode: String(t?.delivery_mode || 'Online & Offline'),
        area: strOrNull(t?.area),
        pincode: strOrNull(t?.pincode),
        city: str(t?.city) ?? 'Mumbai',
        monthlyFeeOnlineInr: toOptionalNumber(t?.monthly_fee_online_inr),
        monthlyFeeOfflineInr: toOptionalNumber(t?.monthly_fee_offline_inr),
        trialSessionFeeInr: toOptionalNumber(t?.trial_session_fee_inr),
        weeklyRecurringFeeInr: toOptionalNumber(t?.weekly_recurring_fee_inr),
        monthlyPack8SessionsInr: toOptionalNumber(t?.monthly_pack_8_sessions_inr),
        hourlyFeeOnlineInr: toOptionalNumber(t?.hourly_fee_online_inr),
        profileCompleted: ta ? Boolean(ta.profile_completed) : true,
        kycVerificationStatus: String(
          ta?.kyc_verification_status || (adminVerified ? 'verified' : 'unsubmitted')
        ),
        adminVerifiedCredentials: adminVerified,
        isActive: ta ? ta.is_active !== false : t ? t.is_active !== false : true,
        isBlocked: Boolean(ta?.is_blocked || t?.is_blocked),
        blockedReason: strOrNull(ta?.blocked_reason || t?.blocked_reason),
        blockedAt: strOrNull(ta?.blocked_at || t?.blocked_at),
        deletedAt: strOrNull(ta?.deleted_at || t?.deleted_at),
        createdAt: strOrNull(ta?.created_at || t?.created_at),
        bookingsCount: tutorBookingsByTutorKey.get(key) ?? 0,
        verificationDocuments: Array.from(docMap.values()),
      };
    })
    .sort((a, b) => {
      // Portal-registered tutors first, then newest.
      if (a.hasPortalAccount !== b.hasPortalAccount) return a.hasPortalAccount ? -1 : 1;
      return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
    });

  // --- Activity providers ----------------------------------------------------------------
  const docsByProviderId = new Map<string, VerificationDocDto[]>();
  for (const d of providerDocRows) {
    pushTo(docsByProviderId, String(d.provider_account_id ?? ''), mapVerificationDoc(d));
  }

  const activityProviders = providerRows.map((p) => {
    const pid = String(p.id);
    const pKey = String(p.provider_key || pid);
    return {
      id: pid,
      providerKey: pKey,
      ownerName: strOrNull(p.owner_name),
      businessName: String(p.business_name || p.owner_name || 'Activity Studio'),
      email: strOrNull(p.email),
      phone: strOrNull(p.phone),
      accountClaimed: Boolean(p.account_claimed),
      profileCompleted: Boolean(p.profile_completed),
      section: String(p.section || 'Class'),
      category: String(p.category || 'art-drawing'),
      categoryName: String(p.category_name || 'Activity'),
      offeringTitle: String(p.offering_title ?? ''),
      specialities: strOrNull(p.specialities),
      deliveryFormat: str(p.delivery_format) ?? 'In-Person Studio',
      area: strOrNull(p.area),
      pincode: strOrNull(p.pincode),
      city: str(p.city) ?? 'Mumbai',
      address: strOrNull(p.address),
      website: strOrNull(p.website),
      instagram: strOrNull(p.instagram),
      ageMin: toOptionalNumber(p.age_min),
      ageMax: toOptionalNumber(p.age_max),
      priceMinInr: toOptionalNumber(p.price_min_inr),
      priceMaxInr: toOptionalNumber(p.price_max_inr),
      priceUnit: strOrNull(p.price_unit),
      schedule: strOrNull(p.schedule),
      totalSeats: toOptionalNumber(p.total_seats),
      seatsBooked: toOptionalNumber(p.seats_booked),
      remainingSeats: toOptionalNumber(p.remaining_seats),
      verificationStatus: String(p.verification_status || 'unverified'),
      adminVerifiedAt: strOrNull(p.admin_verified_at),
      certificationNotes: strOrNull(p.certification_notes),
      isActive: p.is_active !== false,
      isBlocked: Boolean(p.is_blocked),
      blockedReason: strOrNull(p.blocked_reason),
      blockedAt: strOrNull(p.blocked_at),
      deletedAt: strOrNull(p.deleted_at),
      createdAt: strOrNull(p.created_at),
      bookingsCount: Math.max(
        activityBookingsByProviderId.get(pid) ?? 0,
        activityBookingsByProviderKey.get(pKey) ?? 0
      ),
      verificationDocuments: docsByProviderId.get(pid) ?? [],
    };
  });

  // --- Notifications ---------------------------------------------------------------------
  const readCountByNotifId = new Map<string, number>();
  for (const r of notifReadRows) increment(readCountByNotifId, String(r.notification_id ?? ''));

  const notifications = notifRows
    .filter((n) => n.is_active !== false)
    .map((n) => ({
      id: String(n.id),
      recipientRole: String(n.recipient_role || 'all'),
      targetScope: String(n.target_scope || 'all'),
      targetEntityId: strOrNull(n.target_entity_id),
      targetEntityLabel: strOrNull(n.target_entity_label),
      title: String(n.title ?? ''),
      message: String(n.message ?? ''),
      priority: String(n.priority || 'info'),
      createdByName: String(n.created_by_name || 'GharShalaHub Admin'),
      createdAt: String(n.created_at ?? new Date().toISOString()),
      readCount: readCountByNotifId.get(String(n.id)) ?? 0,
    }));

  return {
    parents,
    tutors,
    activityProviders,
    notifications,
    source: 'supabase' as const,
  };
}
